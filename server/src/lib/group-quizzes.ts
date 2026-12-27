import { sql } from "drizzle-orm";

/** The correct answer leaves the server only after this member has answered. */
export function groupQuiz(study: boolean, viewer: string) {
  const target = study ? sql`q.group_post_id=p.id` : sql`q.circle_post_id=a.id`;
  const answered = study
    ? sql`select 1 from public.student_group_votes where post_id=p.id and user_id=${viewer}::uuid`
    : sql`select 1 from app_private.circle_votes where message_id=a.id and user_id=${viewer}::uuid`;
  return sql`exists(select 1 from app_private.group_quizzes q where ${target}) quiz,
    (select q.correct from app_private.group_quizzes q where ${target} and exists(${answered})) correct,`;
}
/** Saves the answer key in the same statement as a newly inserted post. */
export function recordQuiz(study: boolean, correct: number | undefined) {
  if (correct === undefined) return sql``;
  const column = study ? sql`group_post_id` : sql`circle_post_id`;
  return sql`quiz_key as (insert into app_private.group_quizzes(${column},correct)
    select id,${correct}::smallint from posted where inserted),`;
}
/** A replayed request must describe the same quiz. */
export function sameQuiz(study: boolean, correct: number | undefined) {
  const target = study ? sql`q.group_post_id=student_group_posts.id` : sql`q.circle_post_id=circle_messages.id`;
  return sql`and (select q.correct from app_private.group_quizzes q where ${target})
    is not distinct from ${correct ?? null}::smallint`;
}
