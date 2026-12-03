import { randomUUID } from "node:crypto";
import {
  insertAgentTaskRecord, listAgentTaskRecords, logActivity, updateAgentTaskRecord,
  type AgentTaskRecord, type ProviderTask,
} from "./store.js";
import { completeWithProvider } from "./providers.js";

export const AGENTS = [
  { id: "discovery", name: "Discovery Agent", responsibility: "Find and refresh public opportunity listings.", permissions: ["discovery"] },
  { id: "research", name: "Research Agent", responsibility: "Gather evidence about an employer and role.", permissions: ["research"] },
  { id: "eligibility", name: "Eligibility Agent", responsibility: "Compare user-provided eligibility facts with role requirements.", permissions: ["eligibility"] },
  { id: "matching", name: "Matching Agent", responsibility: "Explain fit using the saved profile and job details.", permissions: ["matching"] },
  { id: "cv-tailoring", name: "CV Tailoring Agent", responsibility: "Prepare a truthful CV draft using verified user information.", permissions: ["cv-tailoring"] },
  { id: "cover-letter", name: "Cover Letter Agent", responsibility: "Prepare a reviewable cover-letter draft without inventing facts.", permissions: ["cover-letter"] },
  { id: "application-preparation", name: "Application Preparation Agent", responsibility: "Prepare application materials for explicit user review.", permissions: ["application-preparation"] },
  { id: "deadline", name: "Deadline Agent", responsibility: "Track user-entered application and follow-up dates.", permissions: ["deadline"] },
  { id: "quality-control", name: "Quality Control Agent", responsibility: "Check drafts for consistency, missing facts, and unsupported claims.", permissions: ["quality-control"] },
] as const;

export const MAX_AGENT_ATTEMPTS = 3;
export interface AgentWorkflowContext {
  taskId: string;
  agentId: string;
  input: unknown;
  complete(task: ProviderTask, prompt: string): Promise<string>;
}
export type AgentWorkflow = (context: AgentWorkflowContext) => Promise<unknown>;

export function agentOverview() {
  const tasks = listAgentTaskRecords();
  return AGENTS.map(agent => ({
    ...agent, status: "registered" as const, operational: false,
    recentTasks: tasks.filter(task => task.agentId === agent.id).slice(0, 10),
  }));
}

export function agentTasks(): AgentTaskRecord[] {
  return listAgentTaskRecords();
}

export function recordBlockedAgentTask(agentId: string, action: string): AgentTaskRecord {
  if (!AGENTS.some(agent => agent.id === agentId)) throw new Error("Unknown agent.");
  const now = new Date().toISOString();
  const task: AgentTaskRecord = {
    id: randomUUID(), agentId, status: "blocked", attempts: 0,
    error: action === "submit_application"
      ? "Submission is consequential and requires the existing explicit approval flow; no agent submission workflow is enabled."
      : "This agent is registered, but its workflow tools are not implemented yet.",
    createdAt: now, updatedAt: now,
  };
  insertAgentTaskRecord(task);
  logActivity("agent", `${agentId} task blocked: workflow is not enabled`);
  return task;
}

export async function runAgentWorkflow(
  agentId: string, action: string, input: unknown, workflow?: AgentWorkflow,
): Promise<{ task: AgentTaskRecord; result?: unknown }> {
  const agent = AGENTS.find(candidate => candidate.id === agentId);
  if (!agent) throw new Error("Unknown agent.");
  if (action === "submit_application") {
    const task = recordBlockedAgentTask(agentId, action);
    return { task };
  }
  if (!agent.permissions.some(permission => permission === action) || !workflow) {
    return { task: recordBlockedAgentTask(agentId, action) };
  }
  const now = new Date().toISOString();
  const task: AgentTaskRecord = {
    id: randomUUID(), agentId, status: "queued", attempts: 0, createdAt: now, updatedAt: now,
  };
  insertAgentTaskRecord(task);
  logActivity("agent", `Started ${agentId} agent task`);
  let lastError = "Agent workflow failed";
  for (let attempt = 1; attempt <= MAX_AGENT_ATTEMPTS; attempt++) {
    updateAgentTaskRecord(task.id, { status: "running", attempts: attempt });
    try {
      const result = await workflow({
        taskId: task.id, agentId, input,
        complete: async (providerTask, prompt) => (await completeWithProvider(providerTask, prompt)).text,
      });
      updateAgentTaskRecord(task.id, { status: "completed", attempts: attempt });
      logActivity("agent", `Completed ${agentId} agent task`);
      return { task: { ...task, status: "completed", attempts: attempt, updatedAt: new Date().toISOString() }, result };
    } catch (error) {
      lastError = error instanceof Error ? error.message.replace(/https?:\/\/\S+/gi, "[provider endpoint]") : "Agent workflow failed";
    }
  }
  updateAgentTaskRecord(task.id, { status: "failed", attempts: MAX_AGENT_ATTEMPTS, error: lastError });
  logActivity("agent", `Failed ${agentId} agent task after ${MAX_AGENT_ATTEMPTS} attempts`);
  return {
    task: { ...task, status: "failed", attempts: MAX_AGENT_ATTEMPTS, error: lastError, updatedAt: new Date().toISOString() },
  };
}
