import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";

/** Polls and quizzes in a direct conversation. A quiz has one correct choice. */
export const ballotInput = z
  .object({ options: z.array(z.string().trim().min(1).max(120)).min(2).max(6), correct: z.number().int().min(0).max(5).optional() })
  .strict()
  .refine((ballot) => (ballot.correct === undefined || ballot.correct < ballot.options.length) && new Set(ballot.options.map((option) => option.toLowerCase())).size === ballot.options.length);
export const ballotMessage = z
  .object({ id: z.string().uuid(), body: z.string().trim().min(1).max(1000), replyToMessageId: z.string().uuid().optional(), ballot: ballotInput })
  .strict()
  .transform((message) => ({ ...message, mediaId: undefined, storyId: undefined }));

/** Vote totals are shared. The answer appears only after this viewer votes. */
export function directBallot(viewer: string) {
  return sql`case when m.unsent_at is null then (
    select jsonb_build_object('options',b.options,'quiz',b.correct is not null,
      'my_vote',v.choice,'correct',case when v.choice is not null then b.correct end,
      'votes',(select coalesce(jsonb_object_agg(choice,n),'{}'::jsonb) from
        (select choice,count(*)::int n from app_private.direct_votes where message_id=m.id group by choice) tally))
    from app_private.direct_ballots b left join app_private.direct_votes v
      on v.message_id=b.message_id and v.user_id=${viewer}::uuid where b.message_id=m.id
    ) end`;
}
