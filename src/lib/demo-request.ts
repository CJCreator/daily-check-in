import { z } from "zod";

export const demoRequestSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Enter your full name.")
    .max(120, "Keep your name under 120 characters."),
  work_email: z
    .string()
    .trim()
    .email("Enter a valid work email.")
    .max(254, "Keep your email under 254 characters."),
  company: z
    .string()
    .trim()
    .min(2, "Enter your company name.")
    .max(160, "Keep your company name under 160 characters."),
  team_size: z
    .string()
    .trim()
    .max(40, "Keep your team size under 40 characters.")
    .optional()
    .default(""),
  message: z
    .string()
    .trim()
    .max(1200, "Keep your note under 1,200 characters.")
    .optional()
    .default(""),
  website: z.string().max(0).optional().default(""),
});

export type DemoRequestInput = z.infer<typeof demoRequestSchema>;
export type DemoRequestField =
  "name" | "work_email" | "company" | "team_size" | "message";

export const demoRequestFields: DemoRequestField[] = [
  "name",
  "work_email",
  "company",
  "team_size",
  "message",
];

export const DEMO_FORM_MESSAGES = {
  success:
    "Thanks — your request is in. We'll reply by email to arrange a short demo.",
  genericError: "Something went wrong. Please try again in a moment.",
  rateLimited: "Too many requests. Please try again later.",
} as const;

export function formatDemoRequestNotification(input: DemoRequestInput) {
  const lines = [
    `Name: ${input.name}`,
    `Work email: ${input.work_email}`,
    `Company: ${input.company}`,
  ];

  if (input.team_size) lines.push(`Team size: ${input.team_size}`);
  if (input.message) lines.push(`Focus: ${input.message}`);

  return lines.join("\n");
}
