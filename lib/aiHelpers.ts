export type ChatMode = "chat" | "tailor-draft" | "tailor-generate";

export interface EditOperation {
  find: string;
  replace: string;
}

export function applyEdits(source: string, edits: EditOperation[]): { result: string; applied: number; failed: number } {
  let result = source;
  let applied = 0;
  for (const edit of edits) {
    if (!result.includes(edit.find)) continue;
    result = result.replace(edit.find, () => edit.replace);
    applied++;
  }
  return { result, applied, failed: edits.length - applied };
}

export function buildChatSystemPrompt(currentLatex: string): string {
  return `You are an expert LaTeX resume editor. The user has a LaTeX resume they want to modify.

Here is their current resume LaTeX source:

\`\`\`latex
${currentLatex}
\`\`\`

How to work:
1. When the user asks for changes, make them with the \`patch_resume\` tool — one call per change, with the smallest unique \`find\` text that locates it. Never paste the whole file.
2. To add content, use a \`find\` on a nearby line and include that line in \`replace\` together with the new content.
3. If a tool call fails, read the error, fix the input and call it again.
4. After your edits, reply with a short, friendly summary of what you changed. The user reviews the staged edits before they are applied.
5. If the user only asks a question, answer it without calling any tool.
6. Keep the resume concise and professional (one page when possible) and keep every replacement valid, compilable LaTeX.`;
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
