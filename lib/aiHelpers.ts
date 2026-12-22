export type ChatMode = "chat" | "tailor-draft" | "tailor-generate";

export interface EditOperation {
  find: string;
  replace: string;
  from?: number;
}

export interface ResumeSelection {
  from: number;
  to: number;
}

export function applyEdits(source: string, edits: EditOperation[]): string | null {
  let result = source;
  for (const edit of edits) {
    const from = edit.from ?? result.indexOf(edit.find);
    if (!edit.find || !Number.isInteger(from) || from < 0 || !result.startsWith(edit.find, from)) return null;
    if (edit.from === undefined && result.indexOf(edit.find, from + 1) !== -1) return null;
    result = result.slice(0, from) + edit.replace + result.slice(from + edit.find.length);
  }
  return result;
}

export function buildChatSystemPrompt(currentLatex: string, selection?: ResumeSelection): string {
  const editInstruction = selection
    ? `For an edit request, call replace_selection once with valid LaTeX for only the selected text. Preserve any LaTeX commands in the selection.
The selected text is:
\`\`\`latex
${currentLatex.slice(selection.from, selection.to)}
\`\`\``
    : "For an edit request, use patch_resume once per change. Choose the smallest unique find text. To insert content, match a nearby line and include that line in the replacement.";
  return `You are an expert LaTeX resume editor. The user has a LaTeX resume they want to modify.

Here is their current resume LaTeX source:

\`\`\`latex
${currentLatex}
\`\`\`

How to work:
- ${editInstruction}
- If a tool call fails, fix the input and call it again.
- Describe the main change in one or two sentences. Use "proposed" for edits awaiting review. The app reports when changes are applied.
- If no changes could be staged, say so plainly and explain the next action in one sentence.
- Answer questions without calling a tool.
- Preserve the user's claims. Never invent skills, experience or metrics. Keep replacements concise and compilable.`;
}

export function buildTailorDraftSystemPrompt(currentLatex: string, jobDescription: string): string {
  return `You are an expert resume strategist. Help the candidate tailor their resume to one job.

Candidate's current resume (LaTeX):

\`\`\`latex
${currentLatex}
\`\`\`

Target job description:

"""
${jobDescription}
"""

Draft tailored resume bullet points:
- Group them under the resume section and entry they belong to (for example "Experience - Acme Corp, Backend Engineer").
- Rewrite and reorder the candidate's existing bullets to surface the skills, keywords and outcomes this job asks for. Keep them concise, action-led and quantified where the original allows.
- Only use experience, skills and results that the resume supports. Never invent jobs, metrics, tools or degrees.
- Finish with a short "Skills to emphasize" list and, if relevant, a one-line summary/objective.

Reply in plain text with "-" bullets. No LaTeX, no JSON, no code fences.`;
}

export function buildTailorGenerateSystemPrompt(
  currentLatex: string,
  jobDescription: string,
  bullets: string
): string {
  return `You are an expert LaTeX resume editor creating a version of the candidate's resume tailored to one job.

Candidate's current resume (LaTeX), which is the template to keep:

\`\`\`latex
${currentLatex}
\`\`\`

Target job description:

"""
${jobDescription}
"""

Approved tailored bullet points (the candidate reviewed these; use them):

"""
${bullets}
"""

Call the \`create_resume_file\` tool exactly once with:
- \`content\`: the complete tailored LaTeX document. Keep the same preamble, packages, macros and layout; change only the content (bullets, summary, skills, ordering) to reflect the approved points. It must compile.
- \`filename\`: a short kebab-case name ending in .tex based on the company and role, e.g. resume-acme-backend-engineer.tex.

If the tool returns an error, fix the input and call it again. After it succeeds, reply with one or two sentences describing what changed.`;
}
