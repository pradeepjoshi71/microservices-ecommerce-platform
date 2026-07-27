import { z } from "zod";

export function extractVariables(content) {
  if (typeof content !== "string") return [];
  const regex = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  const vars = new Set();
  let match;
  while ((match = regex.exec(content)) !== null) {
    if (match[1]) {
      vars.add(match[1]);
    }
  }
  return Array.from(vars);
}

export const createPromptSchema = z.object({
  name: z.string().min(1, "Name is required").max(255),
  description: z.string().optional(),
  content: z.string().optional(),
  input_variables: z.array(z.string()).optional(),
  metadata: z.record(z.any()).optional()
});

export const updatePromptSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().optional(),
  version: z.number().int({ message: "Version is required for optimistic locking" })
});

export const createVersionSchema = z.object({
  content: z.string().min(1, "Content is required"),
  input_variables: z.array(z.string()).optional(),
  metadata: z.record(z.any()).optional()
});
