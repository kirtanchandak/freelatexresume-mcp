import type { AgentTool } from "@cline/shared";
import { applyEdits, type EditOperation, type ResumeSelection } from "@/lib/aiHelpers";

export type { EditOperation };

export interface ProposedFile {
  filename: string;
  content: string;
}

interface ResumeToolState {
  getLatex: () => string;
  setLatex: (latex: string) => void;
  recordEdit: (edit: EditOperation) => void;
  setNewFile: (file: ProposedFile) => void;
}

export function buildPatchResumeTool(state: ResumeToolState): AgentTool<EditOperation, string> {
  return {
    name: "patch_resume",
    description:
      "Replace one exact piece of text in the current LaTeX resume. Call it once per change; " +
      "later calls see the result of earlier ones. `find` must match the current source exactly, " +
      "including whitespace and backslashes, and should be long enough to be unique.",
    inputSchema: {
      type: "object",
      properties: {
        find: { type: "string", description: "Exact substring of the current LaTeX source to replace" },
        replace: { type: "string", description: "Replacement text (valid LaTeX)" },
      },
      required: ["find", "replace"],
    },
    execute({ find, replace }) {
      const latex = state.getLatex();
      if (!find) throw new Error("`find` must not be empty.");
      const first = latex.indexOf(find);
      if (first === -1) {
        throw new Error(
          "`find` text was not found in the current resume source. Copy the exact text " +
            "(including whitespace and backslashes) from the source and try again."
        );
      }
      if (latex.indexOf(find, first + 1) !== -1) {
        throw new Error("`find` text appears more than once. Include more surrounding context so it is unique.");
      }
      if (find === replace) throw new Error("The replacement is identical to the original.");
      const result = applyEdits(latex, [{ find, replace }]);
      if (result === null) throw new Error("The exact text could not be replaced.");
      state.setLatex(result);
      state.recordEdit({ find, replace });
      return "Edit staged. The user will review all staged edits before they are applied.";
    },
  };
}

export function buildReplaceSelectionTool(
  state: ResumeToolState,
  selection: ResumeSelection
): AgentTool<{ replacement: string }, string> {
  const original = state.getLatex();
  const find = original.slice(selection.from, selection.to);
  let staged = false;
  return {
    name: "replace_selection",
    description: "Stage a replacement for the user's selected text. The app already knows its exact location.",
    inputSchema: {
      type: "object",
      properties: { replacement: { type: "string", description: "Valid LaTeX for only the selected text" } },
      required: ["replacement"],
    },
    execute({ replacement }) {
      if (staged) throw new Error("A replacement is already staged for this selection.");
      if (typeof replacement !== "string" || replacement === find) throw new Error("Provide a changed replacement.");
      const edit = { from: selection.from, find, replace: replacement };
      const result = applyEdits(original, [edit]);
      if (result === null) throw new Error("The selection could not be replaced.");
      state.setLatex(result);
      state.recordEdit(edit);
      staged = true;
      return "Replacement staged for user review.";
    },
  };
}

export function buildCreateResumeFileTool(state: ResumeToolState): AgentTool<ProposedFile, string> {
  return {
    name: "create_resume_file",
    description:
      "Propose a new resume file in the user's workspace. `content` must be the complete, " +
      "compilable LaTeX document. The user reviews it before the file is created.",
    inputSchema: {
      type: "object",
      properties: {
        filename: { type: "string", description: "Short kebab-case file name ending in .tex, e.g. resume-acme-backend.tex" },
        content: { type: "string", description: "Complete LaTeX source of the new resume" },
      },
      required: ["filename", "content"],
    },
    execute({ filename, content }) {
      const name = filename.trim().replace(/[^\w.-]+/g, "-");
      if (!name.endsWith(".tex")) throw new Error("`filename` must end in .tex.");
      if (!content.includes("\\begin{document}") || !content.includes("\\end{document}")) {
        throw new Error("`content` must be a complete LaTeX document with \\begin{document} and \\end{document}.");
      }
      state.setNewFile({ filename: name, content });
      return `File ${name} staged. The user will review it before it is created.`;
    },
  };
}
