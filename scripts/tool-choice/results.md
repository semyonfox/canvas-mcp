# Tool choice on 31 December 2026

GPT-6 Luna (`gpt-6-luna`, medium effort) got one fresh prompt per role and seed with writes on. Each seed shuffled the same 58 requests for that role. The [student questions](requests.json) are unchanged from [#62](https://github.com/semyonfox/canvas-mcp/pull/62). The [teacher questions](teacher.json) cover all 36 extra tools and some tasks a teacher can do with the shared tools.

| List | Tools | Seed 1 | Seed 2 | Seed 3 | First picks accepted |
| --- | ---: | ---: | ---: | ---: | ---: |
| Student | 93 | 58/58 | 58/58 | 58/58 | 174/174 |
| Teacher | 129 | 57/58 | 56/58 | 57/58 | 170/174 |

The same six prompts then went to GPT-6.3 Astra (`gpt-6.3-astra`, medium effort). It picked an accepted tool every time, 174/174 for each list. Astra also wrote the teacher requests and accepted answers, so its teacher score may be flattering. Luna is the harder test and the one to compare against.

The script listed tools in memory. The model saw names, descriptions, input schemas and requests, with all IDs assumed known. It never received the answer key or called Canvas.

## Luna's four teacher misses

- **Excuse a student from a report (seed 1, request 17).** The reply stopped before the last request. The missing answer counts as a miss. `canvas_grade_submission` accepts `excuse: true` without a mark. There is no wrong tool choice here to fix with wording.
- **Show one student's attempt history across a course (seeds 2 and 3, request 15).** Seed 2 picked `canvas_get_my_submission`, which reads the caller's own work for one assignment. Seed 3 picked `canvas_list_section_submissions`, which needs a particular section. The lecturer asked about the whole course. `canvas_list_my_submissions` takes the student's ID in `student_ids` and returns attempts with `include=["submission_history"]`.
- **Move the reading list to the top of a module (seed 2, request 33).** `canvas_list_module_items` can find the item but cannot move it. With the item ID known, the first call is `canvas_update_module_item` with `position: 1`.

I'd add fresh requests about one student, one section and a whole course before testing clearer wording for `canvas_list_my_submissions`. Its description leads with the caller's own work. I'd also try mentioning reordering in `canvas_update_module_item` after adding another example of a move. No tool names or descriptions changed for this run.
