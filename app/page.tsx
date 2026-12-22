import { Suspense } from "react";
import EditorPage from "@/components/EditorPage";

export default function Home() {
  return (
    <Suspense fallback={<main className="paper-studio studio-section">Loading resumes…</main>}>
      <EditorPage />
    </Suspense>
  );
}
