import type { Question } from "@shared/lib/questions/schema";

import { DoneList } from "@/components/DoneList";
import { hasHydratedCaches } from "@/lib/profileCache";

import { Note } from "./Note";
import { ProfileBlock } from "./ProfileBlock";

/** The browsable done list, or a note while the bank has not loaded yet. */
export function DoneListSection({
  questions,
  doneList,
  attempts,
  correct,
  answered,
}: {
  questions: Question[];
  doneList: string[];
  attempts: { id: string; correct: boolean }[];
  correct: number;
  answered: number;
}) {
  return (
    <ProfileBlock kicker="done">
      {!hasHydratedCaches() && questions.length === 0 ? (
        <Note>Loading the bank…</Note>
      ) : (
        <DoneList
          bank={questions}
          completedIds={doneList}
          attempts={attempts}
          correct={correct}
          answered={answered}
          total={questions.length}
        />
      )}
    </ProfileBlock>
  );
}
