# Semester plans and CGPA

The authenticated learning Worker reads and saves individual semesters at `/v1/learning/grade-plans`. Migration `20261217224007_grade_plans.sql` adds a private table keyed by account, institution, academic session and semester. A server-generated revision guards edits and renames. Saving from a stale copy returns a conflict so that the other device’s results stay intact. Verified school scales determine grade points. A course can repeat in a later semester.

The existing course list and timetable triggers remain in place. The app shows earlier lists for review. Reading a plan never uploads the device archive. Students choose which semester to save. Grade planner projections use completed rows only. The CGPA screen combines saved quality points and units across semesters. It previews edits by replacing that semester’s contribution before computing the new total. The student must explicitly save a plan’s results to include them in the CGPA.

An older Worker without the endpoint, or a Worker awaiting migration, uses the existing flat course list plus an account- and institution-scoped encrypted archive on native. Browser fallback lasts for the session. Native sign-out clears local drafts. Permission and network failures stop the operation instead of switching storage modes. Rolling the Worker back leaves the new table intact. Re-enable the endpoint to restore semester history.

Run `npm test -- tests/grade-plans.test.ts tests/grade-import-validation.test.ts` in the server directory for database integration tests. The repository tests in `tests/grade-record.test.mjs` exercise weighted results, transfers, older servers and session changes.
