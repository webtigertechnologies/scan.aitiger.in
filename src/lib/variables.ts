/** Contact details that templates may use. Labels are what people see when they map a placeholder. */
export const VARIABLES = {
  "contact.first_name": "Contact's first name",
  "contact.name": "Contact's full name",
  "contact.company": "Contact's company",
  "contact.title": "Contact's job title",
  "contact.city": "Contact's city",
  "contact.event": "Event where you met",
  "sender.name": "Sender's name",
} as const;
export type VarName = keyof typeof VARIABLES;
export type Vars = Partial<Record<VarName, string>>;

export const fillText = (text: string, vars: Vars) => text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (all, k: string) => (k in VARIABLES ? (vars[k as VarName] ?? "") : all));
