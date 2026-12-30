# Canvas MCP tool manifest

This is the checked-in inventory for the runtime registry in `src/tools/index.ts`. It contains only tools that are registered by `src/server.ts`; it does not list planned, removed, or commented-out operations. The current catalog has **137 tools across 20 source modules**.

By default only the 73 `canvas_get_*` and `canvas_list_*` tools are registered. The other 64 change Canvas state and need a [write level](#write-levels) set with `CANVAS_ENABLE_WRITES`.

Use MCP `tools/list` for the authoritative live descriptions, input schemas, titles, and safety annotations. This file is intentionally a compact name-level inventory so it stays auditable when Canvas's request fields evolve.

## What a client sees

`CANVAS_MODE` picks the list. In student mode, the default, the server lists 62 tools, or 93 with writes on. In teacher mode it lists 68, or 129 with writes on, which is every student tool plus the teaching and admin ones.

The rest are left out of `tools/list` so a model has fewer near-identical tools to choose from and fewer tokens to read. An unlisted tool is still registered and still answers when called by name in either mode, except that a tool that changes Canvas always needs its write level on. Most clients only let a model call tools they were shown, so set `CANVAS_MODE=teacher` if you teach, assist or administer.

### Teacher tools

Listed only with `CANVAS_MODE=teacher`, because Canvas refuses them to a student or a student gets the same answer from a listed tool:

`canvas_create_course`, `canvas_create_assignment`, `canvas_update_assignment`, `canvas_delete_assignment`, `canvas_create_assignment_group`, `canvas_bulk_update_assignment_dates`, `canvas_assign_peer_review`, `canvas_grade_submission`, `canvas_bulk_grade_submissions`, `canvas_list_section_submissions`, `canvas_get_all_students_status`, `canvas_get_comprehensive_status`, `canvas_create_module`, `canvas_update_module`, `canvas_delete_module`, `canvas_add_module_item`, `canvas_update_module_item`, `canvas_delete_module_item`, `canvas_delete_page`, `canvas_create_announcement`, `canvas_bulk_delete_announcements`, `canvas_create_user`, `canvas_create_quiz`, `canvas_update_quiz`, `canvas_delete_quiz`, `canvas_list_quiz_questions`, `canvas_create_quiz_question`, `canvas_update_quiz_question`, `canvas_delete_quiz_question`, `canvas_list_rubrics`, `canvas_get_rubric`, `canvas_create_rubric`, `canvas_update_rubric`, `canvas_delete_rubric`, `canvas_associate_rubric`, `canvas_grade_with_rubric`

### Older names

Never listed. Each still works and behaves as before, and its replacement can send Canvas the same request. Use the replacement in new prompts, scripts and allowlists:

| Older name | Use instead |
| --- | --- |
| `canvas_submit_grade` | `canvas_grade_submission` |
| `canvas_toggle_module_publish` | `canvas_update_module` |
| `canvas_list_course_announcements` | `canvas_list_discussion_topics` |
| `canvas_get_announcement` | `canvas_get_discussion_topic` |
| `canvas_delete_announcement` | `canvas_delete_discussion_topic` |
| `canvas_get_file_download_url` | `canvas_get_file` |
| `canvas_get_rubric_statistics` | `canvas_get_rubric` |
| `canvas_get_my_rubric_assessment` | `canvas_get_my_submission` |

The replacement needs an argument the older name filled in for you: `only_announcements=true` for `canvas_list_course_announcements`, `include=["rubric_assessment"]` for `canvas_get_my_rubric_assessment`, and `include=["assessments"]` with `style="full"` for `canvas_get_rubric_statistics`.

## Write levels

`CANVAS_ENABLE_WRITES` is `false`, `personal`, `coursework` or `teaching`, and `true` means `teaching`. Each level includes the ones before it. A tool above the level is not registered. In student mode the server lists 80 tools at `personal`, 90 at `coursework` and 93 at `teaching`. In teacher mode it lists 86, 96 and 129.

### Personal

`canvas_mark_submission_read`, `canvas_mark_module_item_read`, `canvas_mark_module_item_done`, `canvas_create_planner_note`, `canvas_update_planner_note`, `canvas_delete_planner_note`, `canvas_mark_planner_item_complete`, `canvas_mark_conversation_read`, `canvas_delete_conversation`, `canvas_dismiss_account_notification`, `canvas_update_notification_preference`, `canvas_update_my_settings`

### Coursework

`canvas_submit_assignment`, `canvas_post_submission_comment`, `canvas_create_discussion_topic`, `canvas_post_discussion_entry`, `canvas_reply_to_discussion_entry`, `canvas_start_quiz_attempt`

### Depends on the request

Registered from the lowest level in the row. When a request needs more than the level that is on, the server refuses it before changing anything.

| Tool | Personal | Coursework | Teaching |
| --- | --- | --- | --- |
| `canvas_create_calendar_event`, `canvas_update_calendar_event`, `canvas_delete_calendar_event` | your own calendar | a group's calendar | any other calendar |
| `canvas_upload_file` | your files | submission and comment files | course files |
| `canvas_delete_file` | your files | group files and files you handed in | any other file |
| `canvas_update_user_profile` | your own profile | | anyone else's |
| `canvas_delete_discussion_topic` | | an ungraded topic you started | any other topic, and announcements |
| `canvas_send_conversation`, `canvas_reply_to_conversation`, `canvas_send_bulk_messages` | | people, groups and course staff | a whole course or section |

At `personal` and `coursework`, the update and delete tools for events, files and topics and the profile tool read from Canvas first to see whose the thing is.

### Teaching

`canvas_create_course`, `canvas_create_assignment`, `canvas_update_assignment`, `canvas_delete_assignment`, `canvas_create_assignment_group`, `canvas_bulk_update_assignment_dates`, `canvas_assign_peer_review`, `canvas_grade_submission`, `canvas_bulk_grade_submissions`, `canvas_submit_grade`, `canvas_create_module`, `canvas_update_module`, `canvas_delete_module`, `canvas_add_module_item`, `canvas_update_module_item`, `canvas_delete_module_item`, `canvas_toggle_module_publish`, `canvas_create_page`, `canvas_update_page`, `canvas_delete_page`, `canvas_revert_page_revision`, `canvas_create_announcement`, `canvas_delete_announcement`, `canvas_bulk_delete_announcements`, `canvas_create_user`, `canvas_create_quiz`, `canvas_update_quiz`, `canvas_delete_quiz`, `canvas_create_quiz_question`, `canvas_update_quiz_question`, `canvas_delete_quiz_question`, `canvas_create_rubric`, `canvas_update_rubric`, `canvas_delete_rubric`, `canvas_associate_rubric`, `canvas_grade_with_rubric`

The page tools are here even though some courses let students edit pages, because a page is course content that the whole class reads.

## Contract notes

- Canvas resource IDs are string-safe. Pass a decimal string for any Canvas ID; safe legacy numeric input remains accepted where applicable.
- List tools use Canvas pagination where the underlying endpoint supports it. JSON results provide both structured MCP content and a JSON text fallback.
- `canvas_bulk_update_assignment_dates` returns Canvas's asynchronous Progress object. Use `canvas_get_progress` with its ID to monitor completion.
- `canvas_get_conversation` explicitly avoids Canvas's default “mark as read on fetch” behavior.
- `canvas_upload_file` and `canvas_submit_assignment` (`online_upload`) run Canvas's three-step upload flow, taking bytes from an allowlisted server path (`CANVAS_UPLOAD_ROOTS`) or from the client as base64. `canvas_upload_file` can also hand out an upload slot for the client to post to directly. See the README section on file uploads.
- `canvas_list_my_coursework` merges planner items with Canvas's missing-submissions list into one status row per assignment, quiz or graded discussion.
- `canvas_submit_assignment` checks submission type, lock state and attempts left before submitting, and allowed extensions for a file uploaded in the same call. Submitting again is a resubmission: Canvas has no API to edit or delete a submitted file.
- `canvas_start_quiz_attempt` uses up an attempt and starts any time limit unless `preview` is set. No tool answers or submits a quiz.
- `canvas_list_my_feedback` is the one tool that uses GraphQL, because it reads unread comment and grade flags without marking anything read. REST's `include[]=read_state` marks submissions read as a side effect, so the submission read tools only accept a fixed include list without it.
- `canvas_list_recent_changes` summarises activity at or after `since` (default seven days ago). Canvas groups new assignments and moved deadlines under `Due Date`, so check the title and summary before reporting a move. The stream can omit changes.
- `canvas_get_my_grade_breakdown` is a local calculation; it reports Canvas's own total alongside when the course exposes one.
- Canvas permissions, not this catalog, determine whether a token may perform a mutating operation. Consult the [official Canvas REST documentation](https://developerdocs.instructure.com/services/canvas) for tenant-specific behavior and permissions.

## Registered tools

### Courses (4)

`canvas_list_courses`, `canvas_get_course`, `canvas_list_sections`, `canvas_create_course`

### Groups (1)

`canvas_list_my_groups`

### Assignments and progress (12)

`canvas_list_assignments`, `canvas_get_assignment`, `canvas_list_assignment_groups`, `canvas_list_missing_assignments`, `canvas_list_my_coursework`, `canvas_create_assignment`, `canvas_update_assignment`, `canvas_delete_assignment`, `canvas_create_assignment_group`, `canvas_bulk_update_assignment_dates`, `canvas_assign_peer_review`, `canvas_get_progress`

### Submissions (10)

`canvas_get_my_submission`, `canvas_list_my_submissions`, `canvas_get_submission_comments`, `canvas_list_peer_reviews_todo`, `canvas_list_peer_reviews_for_assignment`, `canvas_submit_assignment`, `canvas_grade_submission`, `canvas_bulk_grade_submissions`, `canvas_post_submission_comment`, `canvas_list_section_submissions`

### Grades (6)

`canvas_get_my_grades`, `canvas_get_my_grade_breakdown`, `canvas_get_grading_standards`, `canvas_submit_grade`, `canvas_get_all_students_status`, `canvas_get_comprehensive_status`

### Feedback (3)

`canvas_get_assignment_feedback`, `canvas_list_my_feedback`, `canvas_mark_submission_read`

### Modules (14)

`canvas_list_modules`, `canvas_get_module`, `canvas_list_module_items`, `canvas_get_module_item`, `canvas_get_module_item_sequence`, `canvas_mark_module_item_read`, `canvas_mark_module_item_done`, `canvas_create_module`, `canvas_update_module`, `canvas_delete_module`, `canvas_add_module_item`, `canvas_update_module_item`, `canvas_delete_module_item`, `canvas_toggle_module_publish`

### Pages (9)

`canvas_list_pages`, `canvas_get_page`, `canvas_get_front_page`, `canvas_list_page_revisions`, `canvas_get_page_revision`, `canvas_create_page`, `canvas_update_page`, `canvas_delete_page`, `canvas_revert_page_revision`

### Calendar and planner (11)

`canvas_list_calendar_events`, `canvas_list_upcoming_events`, `canvas_list_planner_items`, `canvas_list_todo_items`, `canvas_create_calendar_event`, `canvas_update_calendar_event`, `canvas_delete_calendar_event`, `canvas_create_planner_note`, `canvas_update_planner_note`, `canvas_delete_planner_note`, `canvas_mark_planner_item_complete`

### Announcements (7)

`canvas_list_announcements`, `canvas_list_course_announcements`, `canvas_get_announcement`, `canvas_list_account_notifications`, `canvas_create_announcement`, `canvas_delete_announcement`, `canvas_bulk_delete_announcements`

### Discussions (9)

`canvas_list_discussion_topics`, `canvas_get_discussion_topic`, `canvas_get_discussion_view`, `canvas_list_discussion_entries`, `canvas_get_discussion_entry`, `canvas_create_discussion_topic`, `canvas_post_discussion_entry`, `canvas_reply_to_discussion_entry`, `canvas_delete_discussion_topic`

### Files (8)

`canvas_list_course_files`, `canvas_list_folders`, `canvas_list_folder_files`, `canvas_get_file`, `canvas_get_file_download_url`, `canvas_upload_file`, `canvas_delete_file`, `canvas_get_file_text`

### Messages (8)

`canvas_list_conversations`, `canvas_get_conversation`, `canvas_get_unread_count`, `canvas_mark_conversation_read`, `canvas_send_conversation`, `canvas_reply_to_conversation`, `canvas_send_bulk_messages`, `canvas_delete_conversation`

### Notifications (6)

`canvas_list_activity_stream`, `canvas_list_recent_changes`, `canvas_get_activity_stream_summary`, `canvas_list_communication_channels`, `canvas_dismiss_account_notification`, `canvas_update_notification_preference`

### Profile and settings (6)

`canvas_get_my_profile`, `canvas_get_user_profile`, `canvas_get_my_settings`, `canvas_update_user_profile`, `canvas_update_my_settings`, `canvas_create_user`

### Quizzes (14)

`canvas_list_quizzes`, `canvas_get_quiz`, `canvas_list_my_quizzes`, `canvas_list_my_quiz_submissions`, `canvas_get_my_quiz_submission`, `canvas_create_quiz`, `canvas_update_quiz`, `canvas_delete_quiz`, `canvas_list_quiz_questions`, `canvas_create_quiz_question`, `canvas_update_quiz_question`, `canvas_delete_quiz_question`, `canvas_list_quiz_question_groups`, `canvas_start_quiz_attempt`

### Rubrics (9)

`canvas_list_rubrics`, `canvas_get_rubric`, `canvas_get_rubric_statistics`, `canvas_get_my_rubric_assessment`, `canvas_create_rubric`, `canvas_update_rubric`, `canvas_delete_rubric`, `canvas_associate_rubric`, `canvas_grade_with_rubric`
