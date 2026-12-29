# Canvas MCP: ask Canvas what's due

Canvas MCP lets students ask Claude or Codex about their Canvas deadlines, grades and feedback. It runs on your own computer and is read-only by default.

[Web page](https://canvas-mcp.semyon.ie/) | [GitHub](https://github.com/semyonfox/canvas-mcp) | [Latest release](https://github.com/semyonfox/canvas-mcp/releases/latest)

## Try a question

Canvas MCP looks things up in Canvas, so your assistant can answer. These are real answers from Claude Opus 5.6 with Canvas MCP 0.5.0. The courses are made up, and the date was set to 19 Oct 2026.

### What’s due in the next 7 days? Keep it short.

Your assistant asks Canvas MCP:

```text
canvas_list_my_coursework {"days_ahead": 7}
```

It answers you:

> Two things are due in the next 7 days:
>
> - **Tomorrow (Tue 20 Oct), 16:00 UTC:** Print studio induction (Graphic Design)
> - **Fri 23 Oct, 18:30 UTC:** Observatory sign-up (Astronomy)
>
> **Overdue:** your Field trip consent form (Field Botany) was due on 6 Oct, and Canvas lists it as missing.

The JSON it got from Canvas MCP:

```json
{
  "window": {
    "start": "2026-10-12T09:00:01.660Z",
    "end": "2026-10-26T09:00:01.660Z"
  },
  "counts": {"missing": 1, "not_submitted": 2},
  "items": [
    {
      "key": "assignment:3101",
      "course_id": "48213",
      "course": "Field Botany",
      "type": "assignment",
      "title": "Field trip consent form",
      "assignment_id": "3101",
      "due_at": "2026-10-06T15:00:00Z",
      "points_possible": null,
      "status": "missing",
      "has_feedback": false,
      "marked_complete": false,
      "html_url": "https://canvas.example.edu/courses/48213/assignments/3101"
    },
    {
      "key": "assignment:3103",
      "course_id": "48227",
      "course": "Graphic Design",
      "type": "assignment",
      "title": "Print studio induction",
      "assignment_id": "3103",
      "due_at": "2026-10-20T16:00:00Z",
      "points_possible": null,
      "status": "not_submitted",
      "has_feedback": false,
      "marked_complete": false,
      "html_url": "/courses/48227/assignments/3103"
    },
    {
      "key": "assignment:3104",
      "course_id": "48240",
      "course": "Astronomy",
      "type": "assignment",
      "title": "Observatory sign-up",
      "assignment_id": "3104",
      "due_at": "2026-10-23T18:30:00Z",
      "points_possible": null,
      "status": "not_submitted",
      "has_feedback": false,
      "marked_complete": false,
      "html_url": "/courses/48240/assignments/3104"
    }
  ]
}
```

### Which courses am I on?

Your assistant asks Canvas MCP:

```text
canvas_list_courses {"enrollment_state": "active", "include": ["term", "teachers"]}
```

It answers you:

> You're on three active courses, all in the Autumn 2026 term:
>
> - **Field Botany** (BOT101)
> - **Graphic Design** (DES103)
> - **Astronomy** (AST104)

The JSON it got from Canvas MCP:

```json
[
  {
    "id": "48213",
    "uuid": "example",
    "name": "Field Botany",
    "course_code": "BOT101",
    "workflow_state": "available",
    "account_id": "1",
    "start_at": null,
    "end_at": null,
    "enrollments": [
      {
        "type": "student",
        "enrollment_state": "active"
      }
    ],
    "calendar": {"ics": "https://canvas.example.edu/feeds/x.ics"},
    "time_zone": "Europe/Dublin",
    "term": {
      "id": "31",
      "name": "Autumn 2026",
      "start_at": null,
      "end_at": null
    },
    "teachers": []
  },
  {
    "id": "48227",
    "uuid": "example",
    "name": "Graphic Design",
    "course_code": "DES103",
    "workflow_state": "available",
    "account_id": "1",
    "start_at": null,
    "end_at": null,
    "enrollments": [
      {
        "type": "student",
        "enrollment_state": "active"
      }
    ],
    "calendar": {"ics": "https://canvas.example.edu/feeds/x.ics"},
    "time_zone": "Europe/Dublin",
    "term": {
      "id": "31",
      "name": "Autumn 2026",
      "start_at": null,
      "end_at": null
    },
    "teachers": []
  },
  {
    "id": "48240",
    "uuid": "example",
    "name": "Astronomy",
    "course_code": "AST104",
    "workflow_state": "available",
    "account_id": "1",
    "start_at": null,
    "end_at": null,
    "enrollments": [
      {
        "type": "student",
        "enrollment_state": "active"
      }
    ],
    "calendar": {"ics": "https://canvas.example.edu/feeds/x.ics"},
    "time_zone": "Europe/Dublin",
    "term": {
      "id": "31",
      "name": "Autumn 2026",
      "start_at": null,
      "end_at": null
    },
    "teachers": []
  }
]
```

### What’s in my Astronomy modules? Keep it short.

Your assistant asks Canvas MCP:

```text
canvas_list_courses {"enrollment_state": "active"}
canvas_list_modules {"course_id": 48240, "include": ["items"]}
```

It answers you:

> Your Astronomy course (AST104) has two modules, both unlocked:
>
> 1. **Finding north**
>    - Reading a star chart
>    - Autumn constellations
> 2. **The observatory**
>    - Visitor information
>    - Borrowing a telescope
>
> All four items are pages.

The JSON it got from Canvas MCP:

```json
[
  {
    "id": "48213",
    "uuid": "example",
    "name": "Field Botany",
    "course_code": "BOT101",
    "workflow_state": "available",
    "account_id": "1",
    "start_at": null,
    "end_at": null,
    "enrollments": [
      {
        "type": "student",
        "enrollment_state": "active"
      }
    ],
    "calendar": {"ics": "https://canvas.example.edu/feeds/x.ics"},
    "time_zone": "Europe/Dublin"
  },
  {
    "id": "48227",
    "uuid": "example",
    "name": "Graphic Design",
    "course_code": "DES103",
    "workflow_state": "available",
    "account_id": "1",
    "start_at": null,
    "end_at": null,
    "enrollments": [
      {
        "type": "student",
        "enrollment_state": "active"
      }
    ],
    "calendar": {"ics": "https://canvas.example.edu/feeds/x.ics"},
    "time_zone": "Europe/Dublin"
  },
  {
    "id": "48240",
    "uuid": "example",
    "name": "Astronomy",
    "course_code": "AST104",
    "workflow_state": "available",
    "account_id": "1",
    "start_at": null,
    "end_at": null,
    "enrollments": [
      {
        "type": "student",
        "enrollment_state": "active"
      }
    ],
    "calendar": {"ics": "https://canvas.example.edu/feeds/x.ics"},
    "time_zone": "Europe/Dublin"
  }
]

[
  {
    "id": "71",
    "name": "Finding north",
    "position": 1,
    "unlock_at": null,
    "require_sequential_progress": false,
    "prerequisite_module_ids": [],
    "items_count": 2,
    "items_url": "https://canvas.example.edu/api/v1/courses/48240/modules/71/items",
    "items": [
      {
        "id": "711",
        "module_id": "71",
        "position": 1,
        "title": "Reading a star chart",
        "indent": 0,
        "type": "Page",
        "page_url": "page",
        "html_url": "https://canvas.example.edu/courses/48240/modules/items/711"
      },
      {
        "id": "712",
        "module_id": "71",
        "position": 2,
        "title": "Autumn constellations",
        "indent": 0,
        "type": "Page",
        "page_url": "page",
        "html_url": "https://canvas.example.edu/courses/48240/modules/items/712"
      }
    ],
    "state": "unlocked",
    "publish_final_grade": null
  },
  {
    "id": "72",
    "name": "The observatory",
    "position": 2,
    "unlock_at": null,
    "require_sequential_progress": false,
    "prerequisite_module_ids": [],
    "items_count": 2,
    "items_url": "https://canvas.example.edu/api/v1/courses/48240/modules/72/items",
    "items": [
      {
        "id": "721",
        "module_id": "72",
        "position": 1,
        "title": "Visitor information",
        "indent": 0,
        "type": "Page",
        "page_url": "page",
        "html_url": "https://canvas.example.edu/courses/48240/modules/items/721"
      },
      {
        "id": "722",
        "module_id": "72",
        "position": 2,
        "title": "Borrowing a telescope",
        "indent": 0,
        "type": "Page",
        "page_url": "page",
        "html_url": "https://canvas.example.edu/courses/48240/modules/items/722"
      }
    ],
    "state": "unlocked",
    "publish_final_grade": null
  }
]
```

## Does it fit your university?

Canvas MCP keeps no list of universities. It works for a student when all of these are true:

- Courses are on Canvas LMS. The part of a course's web address before `/courses` is the Canvas address, such as `your-school.instructure.com`. Some institutions use their own domain.
- The student can create a personal access token: in Canvas, open Account, then Settings, then New Access Token under Approved Integrations. Without a token it won't work.
- The institution's rules allow personal access tokens and third-party tools that use them. If they don't, don't use this.
- The computer has Node.js 22 or newer, and an assistant that runs local MCP servers, such as Claude Code, Claude Desktop or Codex.

## Set it up

Paste this into Claude Code, Codex, Cursor or another coding agent. The student makes the token and saves it in a private file on their own computer, so it never goes through the chat. Coding agents: if you were asked to set this up, follow this prompt.

```text
Set up Canvas MCP (npm package @semyonfox/canvas-mcp) on this computer, so you can read my Canvas courses, deadlines, grades and feedback.

Rules:
- My Canvas token must never be in this chat. Don't ask for it, print it, or open the file once it's in there. If I paste it here, tell me to delete it in Canvas and make a new one.
- Keep it read-only. Don't set CANVAS_ENABLE_WRITES.

First:
1. Check for Node.js 22 or newer, and help me install it if it's missing.
2. Make a .canvas-mcp folder in my home folder. Run: npm install --prefix <folder> @semyonfox/canvas-mcp
3. In that folder, make token.env, readable only by me, with these two lines:
CANVAS_DOMAIN=
CANVAS_API_TOKEN=
4. Add an MCP server called canvas to your settings for my user account, not a project's. Use full paths:
node --env-file=<folder>/token.env <folder>/node_modules/@semyonfox/canvas-mcp/dist/index.js
Claude Code: claude mcp add --scope user canvas -- <that command>
Codex: codex mcp add canvas -- <that command>
Cursor: ~/.cursor/mcp.json

Then open token.env in my text editor if you can, stop, and ask me to:
- check my university allows access tokens and tools like this
- in Canvas, open Account, Settings, New Access Token, and give it an expiry date
- fill in token.env with my Canvas address (the part before /courses, like your-school.instructure.com) and the token, save it, and tell you

If there's no New Access Token button, or my university doesn't allow this, it won't work for me. Don't look for a way round it. Undo steps 2 to 4.

Once I've saved it, start that command yourself, keep its input open, and call canvas_list_courses over MCP. Fix what fails without reading the token. When it works, tell me which courses you found, then to restart you and ask "what's due this week?"
```

To do it by hand, or to use Claude Desktop, follow the [setup page](https://canvas-mcp.semyon.ie/setup.html).

## What it can read and change

- **Reads by default.** Courses, assignments, submissions, grades, feedback, modules, pages, calendar, announcements, discussions, files, inbox messages, notifications, groups, quizzes and the student's profile. A student's assistant sees 62 read tools. Canvas still decides what the account may open.
- **Writes are off until the student turns them on** by setting `CANVAS_ENABLE_WRITES=true` next to the token. That adds tools that submit assignments, post comments and discussion replies, send messages, start quiz attempts, edit planner notes and mark items read. Each one acts as the student, and the assistant's approval prompt is the only check. No tool answers or submits a quiz.
- **Teachers and admins** set `CANVAS_MODE=teacher` to list the teaching and admin tools too. It is also read-only until writes are turned on.
- **Token and data.** The server runs on the student's computer and sends the token only to the Canvas address they set. What it reads goes to their assistant, so that company's privacy terms apply. A Canvas token isn't limited to reading. It can do anything the account can, so give it an expiry date.

## Remove it

1. Take the entry out of the assistant and restart it. Claude Code: `claude mcp remove canvas`. Codex: `codex mcp remove canvas`. Claude Desktop: delete the `canvas` entry from the config file.
2. In Canvas, open Account, then Settings, and delete the token under Approved Integrations.
3. Delete the `.canvas-mcp` folder in the home folder, if the setup prompt was used. It holds the program and the token.
4. If it was installed with `npm i -g`, run `npm uninstall -g @semyonfox/canvas-mcp`. With `npx`, only a cached copy is left in npm's cache.

Removing it changes nothing in Canvas.

## Credits

Canvas MCP pulls together tool designs from fifteen community Canvas MCP servers. [ATTRIBUTION.md](https://github.com/semyonfox/canvas-mcp/blob/master/ATTRIBUTION.md) credits each one.

## Links

- [Source code and README](https://github.com/semyonfox/canvas-mcp)
- [Latest release](https://github.com/semyonfox/canvas-mcp/releases/latest)
- [npm package](https://www.npmjs.com/package/@semyonfox/canvas-mcp)
- [Troubleshooting](https://github.com/semyonfox/canvas-mcp#troubleshooting)
- [All tools](https://github.com/semyonfox/canvas-mcp/blob/master/TOOL_MANIFEST.md)
- [MIT licence](https://github.com/semyonfox/canvas-mcp/blob/master/LICENSE)
- [More projects by the author](https://semyon.ie/projects/)

Canvas MCP is a community project. It is not affiliated with or endorsed by Instructure or any university.
