import { z } from "zod";

import { CATEGORY_KEYS } from "./categories";

export const wikipediaSourceSchema = z.object({
  kind: z.literal("wikipedia"),
  title: z.string().min(1),
  label: z.string().min(1),
});

export const urlSourceSchema = z.object({
  kind: z.literal("url"),
  url: z.url(),
  label: z.string().min(1),
});

export const noSourceSchema = z.object({
  kind: z.literal("none"),
});

export const sourceSchema = z.discriminatedUnion("kind", [
  wikipediaSourceSchema,
  urlSourceSchema,
  noSourceSchema,
]);

export type QuestionSource = z.infer<typeof sourceSchema>;

export const questionSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z]{3}-\d{4}$/, "id must be three lowercase letters, a dash and four digits, like 'hst-0001'"),
  text: z.string().min(10).max(400),
  options: z
    .array(z.string().min(1).max(120))
    .length(4, "a question must have exactly 4 options"),
  answer: z.string().min(1),
  category: z.enum(CATEGORY_KEYS),
  tags: z.array(z.string().min(1)).max(6).default([]),
  difficulty: z.number().int().min(1).max(5),
  explanation: z.string().min(20).max(600),
  source: sourceSchema,
  answerAliases: z.array(z.string().min(1)).max(8).default([]),
  status: z.enum(["draft", "review", "published", "rejected"]).default("draft"),
  addedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "addedAt must be YYYY-MM-DD"),
});

export type Question = z.infer<typeof questionSchema>;

export { LENGTH_CAPS, lengthViolations } from "./limits";
}
