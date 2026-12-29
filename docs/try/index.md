# Canvas MCP: ask Canvas what's due

Canvas MCP lets students ask Claude or Codex about their Canvas deadlines, grades and feedback. It runs on your own computer and is read-only by default.

[Web page](https://canvas-mcp.semyon.ie/) | [GitHub](https://github.com/semyonfox/canvas-mcp) | [Latest release](https://github.com/semyonfox/canvas-mcp/releases/latest)

## How a question becomes an answer

MCP is a standard way for an assistant such as Claude or Codex to ask another program for something. Canvas MCP is the program that looks things up in Canvas.

1. You ask: "what do i still have to hand in over the next 7 days? keep it short"
2. Your assistant asks Canvas MCP:

```json
{
  "name": "canvas_list_my_coursework",
  "arguments": { "days_ahead": 7 }
}
```

3. Canvas MCP sends back JSON. Here are its items, trimmed to four fields each:

```json
[
  {
    "course": "Field Botany",
    "title": "Field trip consent form",
    "due_at": "2026-10-06T15:00:00Z",
    "status": "missing"
  },
  {
    "course": "Graphic Design",
    "title": "Print studio induction",
    "due_at": "2026-10-20T16:00:00Z",
    "status": "not_submitted"
  },
  {
    "course": "Astronomy",
    "title": "Observatory sign-up",
    "due_at": "2026-10-23T18:30:00Z",
    "status": "not_submitted"
  }
]
```

4. The assistant reads that as a list of three pieces of work.
5. It answers you:

> You have two things due in the next 7 days, plus one overdue:
>
> - **Print studio induction** (Graphic Design): tomorrow, Tue 20 Oct, 16:00
> - **Observatory sign-up** (Astronomy): Fri 23 Oct, 18:30
> - **Overdue: Field trip consent form** (Field Botany): was due Tue 6 Oct, 15:00, and Canvas marks it as missing

The question, request and reply are from a real run of Canvas MCP 0.5.0 with Claude Opus 5.6, using made-up courses and a date of Monday 19 October 2026. The full result also has a date range, counts and more fields for each item.

## Does it fit your university?

Canvas MCP keeps no list of universities. It works for a student when all of these are true:

- Courses are on Canvas LMS. The part of a course's web address before `/courses` is the Canvas address, such as `your-school.instructure.com`. Some institutions use their own domain.
- The student can create a personal access token: in Canvas, open Account, then Settings, then New Access Token under Approved Integrations. Without a token it won't work.
- The institution's rules allow personal access tokens and third-party tools that use them. If they don't, don't use this.
- The computer has Node.js 22 or newer, and an assistant that runs local MCP servers, such as Claude Code, Claude Desktop or Codex.

## Set it up

Paste this into Claude Code, Codex, Cursor or another coding agent. The student makes the token and saves it in a private file on their own computer, so it never goes through the chat.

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

Canvas MCP pulls together tool designs from fifteen community Canvas MCP servers. It would not exist without the work of Vishal Sachdev ([vishalsachdev/canvas-mcp](https://github.com/vishalsachdev/canvas-mcp)), DMontgomery40 ([mcp-canvas-lms](https://github.com/DMontgomery40/mcp-canvas-lms)), R. Huijts ([r-huijts/canvas-mcp](https://github.com/r-huijts/canvas-mcp)), mtgibbs ([canvas-lms-mcp](https://github.com/mtgibbs/canvas-lms-mcp)), ahnopologetic ([canvas-lms-mcp](https://github.com/ahnopologetic/canvas-lms-mcp)), Aryan Keluskar ([aryankeluskar/canvas-mcp](https://github.com/aryankeluskar/canvas-mcp)), a-ariff (canvas-mcp), sweeden-ttu ([canvas-lms-mcp](https://github.com/sweeden-ttu/canvas-lms-mcp)), Jon-Vii (canvas-student-mcp), Kuria Mbatia ([Canvas-MCP-server](https://github.com/Kuria-Mbatia/Canvas-MCP-server)), enkhbold470 ([mcp-server-canvas](https://github.com/enkhbold470/mcp-server-canvas)), Shashwat Mishra ([poke-canvas-mcp](https://github.com/Shashwatpog/poke-canvas-mcp)), Fireiscoolsolo ([canvas-lms-mcp-local](https://github.com/Fireiscoolsolo/canvas-lms-mcp-local)), Solvent-Duck ([canvas-reader](https://github.com/Solvent-Duck/canvas-reader)) and ckt1031 ([canvas-student-mcp](https://github.com/ckt1031/canvas-student-mcp)).

[ATTRIBUTION.md](https://github.com/semyonfox/canvas-mcp/blob/master/ATTRIBUTION.md) records which ideas came from where, along with each project's licence and copyright notice.

## Links

- [Source code and README](https://github.com/semyonfox/canvas-mcp)
- [Latest release](https://github.com/semyonfox/canvas-mcp/releases/latest)
- [npm package](https://www.npmjs.com/package/@semyonfox/canvas-mcp)
- [Troubleshooting](https://github.com/semyonfox/canvas-mcp#troubleshooting)
- [All tools](https://github.com/semyonfox/canvas-mcp/blob/master/TOOL_MANIFEST.md)
- [Attribution](https://github.com/semyonfox/canvas-mcp/blob/master/ATTRIBUTION.md)
- [MIT licence](https://github.com/semyonfox/canvas-mcp/blob/master/LICENSE)
- [More projects by the author](https://semyon.ie/projects/)

Canvas MCP is a community project. It is not affiliated with or endorsed by Instructure or any university.
