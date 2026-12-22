import { NextRequest } from "next/server";
import { Agent } from "@cline/agents";
import { isBuiltInProviderId, normalizeProviderId } from "@cline/llms";
import type { AgentMessage, AgentRuntimeEvent, AgentTool } from "@cline/shared";
import { createClient } from "@/lib/supabase/server";
import { decrypt } from "@/lib/crypto";
import { isFilesystemMode, getLocalKey } from "@/lib/localKeyStore";
import { getProvider, isKeylessProvider } from "@/lib/aiProviders";
import {
  buildChatSystemPrompt,
  buildTailorDraftSystemPrompt,
  buildTailorGenerateSystemPrompt,
  type ChatMode,
  type ResumeSelection,
} from "@/lib/aiHelpers";
import {
  buildCreateResumeFileTool,
  buildPatchResumeTool,
  buildReplaceSelectionTool,
  type EditOperation,
  type ProposedFile,
} from "@/lib/aiTools";

const MAX_ITERATIONS = 8;

interface ChatRequestBody {
  messages?: Array<{ role: string; content: string }>;
  provider?: string;
  model?: string;
  /** Present only for anonymous users, whose keys live in their browser. */
  apiKey?: string;
  baseUrl?: string;
  mode?: ChatMode | "connection-test";
  latexSource?: string;
  selection?: ResumeSelection;
  jobDescription?: string;
  bullets?: string;
}

function jsonError(error: string, status: number) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function resolveCredentials(
  body: ChatRequestBody,
  provider: string
): Promise<{ apiKey: string; baseUrl?: string } | { error: string; status: number }> {
  if (typeof body.apiKey === "string") {
    return { apiKey: body.apiKey, baseUrl: body.baseUrl || undefined };
  }

  if (isFilesystemMode()) {
    const key = await getLocalKey(provider);
    if (!key) return { error: `No API key found for provider "${provider}". Add one in settings.`, status: 400 };
    return { apiKey: key.api_key, baseUrl: key.base_url || undefined };
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Add an API key to use AI chat.", status: 401 };

  const { data: keyRow, error: keyError } = await supabase
    .from("api_keys")
    .select("encrypted_key, base_url")
    .eq("user_id", user.id)
    .eq("provider", provider)
    .single();

  if (keyError || !keyRow) {
    return { error: `No API key found for provider "${provider}". Add one in settings.`, status: 400 };
  }

  try {
    return { apiKey: await decrypt(keyRow.encrypted_key), baseUrl: keyRow.base_url || undefined };
  } catch {
    return { error: "Failed to decrypt API key. Try re-saving it.", status: 500 };
  }
}

function toClineProviderId(provider: string, baseUrl?: string): string | null {
  if (provider === "openai") return baseUrl ? "openai-compatible" : "openai-native";
  const normalized = normalizeProviderId(provider);
  return isBuiltInProviderId(normalized) ? normalized : null;
}

function toAgentMessage(role: "user" | "assistant", text: string): AgentMessage {
  return {
    id: crypto.randomUUID(),
    role,
    content: [{ type: "text", text }],
    createdAt: Date.now(),
  };
}

export async function POST(req: NextRequest) {
  const body = (await req.json()) as ChatRequestBody;
  const mode = body.mode ?? "chat";
  const provider = body.provider || "openai";
  const latexSource = body.latexSource ?? "";
  if (typeof latexSource !== "string") return jsonError("Invalid resume source.", 400);
  const selection = mode === "chat" ? body.selection : undefined;
  if (selection && (!Number.isInteger(selection.from) || !Number.isInteger(selection.to) ||
    selection.from < 0 || selection.to <= selection.from || selection.to > latexSource.length ||
    !latexSource.slice(selection.from, selection.to).trim())) {
    return jsonError("Select resume text before requesting a rewrite.", 400);
  }

  const history = (body.messages ?? []).filter(
    (m): m is { role: "user" | "assistant"; content: string } =>
      (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim() !== ""
  );
  const lastMessage = history.at(-1);
  if (!lastMessage || lastMessage.role !== "user") {
    return jsonError("messages must end with a user message", 400);
  }
  if (!body.model) return jsonError("model is required", 400);
  if ((mode === "tailor-draft" || mode === "tailor-generate") && !body.jobDescription?.trim()) {
    return jsonError("jobDescription is required", 400);
  }

  const credentials = await resolveCredentials(body, provider);
  if ("error" in credentials) return jsonError(credentials.error, credentials.status);
  if (!credentials.apiKey && !isKeylessProvider(provider)) {
    return jsonError(`No API key found for provider "${provider}". Add one in settings.`, 400);
  }

  const baseUrl = credentials.baseUrl ?? getProvider(provider)?.defaultBaseUrl;
  const providerId = toClineProviderId(provider, credentials.baseUrl);
  if (!providerId) return jsonError(`Unknown provider "${provider}".`, 400);

  let workingLatex = latexSource;
  const edits: EditOperation[] = [];
  let newFile: ProposedFile | null = null;
  const toolState = {
    getLatex: () => workingLatex,
    setLatex: (latex: string) => { workingLatex = latex; },
    recordEdit: (edit: EditOperation) => { edits.push(edit); },
    setNewFile: (file: ProposedFile) => { newFile = file; },
  };

  let systemPrompt: string;
  let tools: AgentTool[];
  if (mode === "connection-test") {
    systemPrompt = "Reply briefly to confirm that the API connection works.";
    tools = [];
  } else if (mode === "tailor-draft") {
    systemPrompt = buildTailorDraftSystemPrompt(latexSource, body.jobDescription!);
    tools = [];
  } else if (mode === "tailor-generate") {
    systemPrompt = buildTailorGenerateSystemPrompt(latexSource, body.jobDescription!, body.bullets ?? "");
    tools = [buildCreateResumeFileTool(toolState) as AgentTool];
  } else {
    systemPrompt = buildChatSystemPrompt(latexSource, selection);
    const editTool = selection ? buildReplaceSelectionTool(toolState, selection) : buildPatchResumeTool(toolState);
    tools = [editTool as AgentTool];
  }

  let agent: Agent;
  try {
    agent = new Agent({
      providerId,
      modelId: body.model,
      apiKey: credentials.apiKey || undefined,
      baseUrl,
      systemPrompt,
      tools,
      toolExecution: "sequential",
      maxIterations: MAX_ITERATIONS,
      initialMessages: history.slice(0, -1).map((m) => toAgentMessage(m.role, m.content)),
    });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "Failed to start the AI agent", 400);
  }

  if (mode === "connection-test") {
    const onAbort = () => agent.abort("client_cancelled");
    req.signal.addEventListener("abort", onAbort, { once: true });
    try {
      const result = await agent.run("Reply with OK.");
      return result.status === "completed"
        ? Response.json({ ok: true })
        : jsonError(result.error?.message || "The provider did not complete the test.", 502);
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Could not connect to the provider.", 502);
    } finally {
      req.signal.removeEventListener("abort", onAbort);
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          // Client disconnected.
        }
      };

      let sentText = false;
      let lastTextIteration: number | null = null;
      const unsubscribe = agent.subscribe((event: AgentRuntimeEvent) => {
        if (event.type === "assistant-text-delta") {
          const separator = sentText && event.iteration !== lastTextIteration ? "\n\n" : "";
          lastTextIteration = event.iteration;
          sentText = true;
          send({ choices: [{ delta: { content: separator + event.text } }] });
        } else if (event.type === "tool-started") {
          send({ type: "tool", name: event.toolCall.toolName, status: "started" });
        } else if (event.type === "tool-finished") {
          const result = event.message.content.find(
            (part) => part.type === "tool-result" && part.toolCallId === event.toolCall.toolCallId
          );
          const isError = result?.type === "tool-result" && result.isError;
          const output = result?.type === "tool-result" ? (result.output as { error?: unknown } | null) : null;
          send({
            type: "tool",
            name: event.toolCall.toolName,
            status: isError ? "error" : "done",
            ...(isError ? { error: String(output?.error ?? "Tool failed") } : {}),
          });
        }
      });

      const onAbort = () => agent.abort("client_cancelled");
      req.signal.addEventListener("abort", onAbort, { once: true });

      try {
        const result = await agent.run(lastMessage.content);
        if (result.status === "failed") {
          send({ type: "error", error: result.error?.message || "The AI run failed." });
        } else if (result.status === "completed") {
          send({ type: "proposal", edits, newFile });
        }
      } catch (err) {
        send({ type: "error", error: err instanceof Error ? err.message : "The AI run failed." });
      } finally {
        unsubscribe();
        req.signal.removeEventListener("abort", onAbort);
        try {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        } catch {
          // Already closed.
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
