import { z } from "zod";
import type { Profile, Resume } from "../types.js";

const stringList = z.array(z.string().trim().max(1000)).max(500);
const optionalText = z.string().max(20_000).optional();

export const profilePatchSchema = z.object({
  firstName: z.string().max(120).optional(),
  lastName: z.string().max(120).optional(),
  email: z.string().max(320).optional(),
  phone: z.string().max(80).optional(),
  location: z.string().max(300).optional(),
  linkedin: z.string().max(1000).optional(),
  github: z.string().max(1000).optional(),
  website: z.string().max(1000).optional(),
  workAuthorizedUS: z.boolean().optional(),
  needsSponsorship: z.boolean().optional(),
  willingToRelocate: z.boolean().optional(),
  salaryExpectation: z.string().max(500).optional(),
  noticePeriod: z.string().max(200).optional(),
  pronouns: z.string().max(100).optional(),
  story: optionalText,
  voiceSamples: stringList.optional(),
  proofPoints: stringList.optional(),
  avoidClaims: stringList.optional(),
  eeo: z.record(z.string(), z.string().max(500)).optional(),
  targets: z.object({
    titles: stringList.optional(), keywords: stringList.optional(), locations: stringList.optional(),
    remoteOk: z.boolean().optional(), excludeCompanies: stringList.optional(),
    excludeKeywords: stringList.optional(), minSalary: z.number().finite().nonnegative().optional(),
    seniority: stringList.optional(),
  }).partial().optional(),
  education: z.array(z.object({
    school: z.string().trim().min(1).max(500), degree: z.string().max(300).optional(),
    discipline: z.string().max(300).optional(), startYear: z.number().int().min(1900).max(2100).optional(),
    endYear: z.number().int().min(1900).max(2100).optional(),
  }).strict()).max(100).optional(),
  certifications: z.array(z.object({
    name: z.string().trim().min(1).max(300), issuer: z.string().max(300).optional(),
    issuedAt: z.string().max(100).optional(), expiresAt: z.string().max(100).optional(),
  }).strict()).max(200).optional(),
  careerPreferences: z.object({
    employmentTypes: stringList.optional(), industries: stringList.optional(), workModes: stringList.optional(),
  }).strict().optional(),
  salaryPreferences: z.object({
    minimum: z.number().finite().nonnegative().optional(), target: z.number().finite().nonnegative().optional(),
    currency: z.string().max(8).optional(), period: z.string().max(40).optional(),
  }).strict().optional(),
  locationPreferences: z.object({
    locations: stringList.optional(), remote: z.boolean().optional(), willingToRelocate: z.boolean().optional(),
  }).strict().optional(),
  studyPreferences: z.object({
    programs: stringList.optional(), fields: stringList.optional(), institutions: stringList.optional(),
    levels: stringList.optional(), locations: stringList.optional(),
  }).strict().optional(),
  eligibility: z.object({
    workAuthorization: z.string().max(300).optional(), sponsorshipRequired: z.boolean().optional(),
    citizenship: z.string().max(200).optional(), notes: z.string().max(2000).optional(),
  }).strict().optional(),
  savedAnswers: z.record(z.string().max(2000), z.string().max(20_000)).optional(),
  resumes: z.record(z.string().max(100), z.object({ pdf: z.string().max(2000), useFor: stringList.optional() }).strict()).optional(),
  defaultResume: z.string().max(100).optional(),
  resumePdf: z.string().max(2000).optional(),
}).strict();

export const resumeSchema = z.object({
  name: z.string().trim().min(1).max(300), headline: z.string().max(1000).optional(),
  contact: z.object({
    email: z.string().max(320).optional(), phone: z.string().max(80).optional(),
    location: z.string().max(300).optional(), links: stringList.optional(),
  }).strict(),
  summary: z.string().max(20_000).optional(),
  experience: z.array(z.object({
    company: z.string().trim().min(1).max(500), title: z.string().trim().min(1).max(500),
    location: z.string().max(300).optional(), start: z.string().max(100).optional(),
    end: z.string().max(100).optional(), bullets: stringList,
  }).strict()).max(200),
  education: z.array(z.object({
    school: z.string().max(500), degree: z.string().max(300).optional(), location: z.string().max(300).optional(),
    start: z.string().max(100).optional(), end: z.string().max(100).optional(), details: stringList.optional(),
  }).strict()).max(100),
  projects: z.array(z.object({
    name: z.string().max(300), description: z.string().max(5000).optional(),
    link: z.string().max(1000).optional(), bullets: stringList,
  }).strict()).max(200).optional(),
  skills: stringList.optional(),
  extras: z.array(z.object({ heading: z.string().max(300), items: stringList }).strict()).max(100).optional(),
}).strict();

export function validateProfilePatch(value: unknown): Partial<Profile> {
  return profilePatchSchema.parse(value) as Partial<Profile>;
}

export function validateResume(value: unknown): Resume {
  return resumeSchema.parse(value) as Resume;
}
