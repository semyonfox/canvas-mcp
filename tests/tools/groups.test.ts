import { describe, expect, it } from "vitest";
import { groupTools } from "../../src/tools/groups.js";
import { API, fakeNetwork, json, on, run } from "../fixtures/uploads.js";

const groups = `${API}/users/self/groups?per_page=100`;
const team = { id: "9007199254740993", name: "Project A", course_id: "5", members_count: 2 };

describe("canvas_list_my_groups", () => {
    it("lists just the student's groups without fetching rosters by default", async () => {
        const { canvas, calls } = fakeNetwork([
            on("GET", groups, () => json(200, [{ ...team, users: [{ email: "private@example.org" }] }])),
        ]);

        const result = await run(groupTools, "canvas_list_my_groups", {}, canvas);
        expect(result.structuredContent).toEqual([team]);
        expect(calls.map((call) => call.url)).toEqual([groups]);
    });

    it("keeps unavailable rosters separate and returns only names and IDs across pages", async () => {
        const club = { id: 8, name: "Book club", members_count: 3 };
        const roster = `${API}/groups/${team.id}/users?per_page=100`;
        const privateFields = { email: "private@example.org", login_id: "login123", sis_user_id: "sis456" };
        const { canvas, calls } = fakeNetwork([
            on("GET", groups, () => json(200, [club], { link: `<${groups}&page=2>; rel="next"` })),
            on("GET", `${groups}&page=2`, () => json(200, [team])),
            on("GET", `${API}/groups/8/users?per_page=100`, () => json(403, privateFields)),
            on("GET", roster, () => json(200, [{ id: 1, name: "Ali", ...privateFields }], {
                link: `<${roster}&page=2>; rel="next"`,
            })),
            on("GET", `${roster}&page=2`, () => json(200, [{ id: "2", name: "Sam" }])),
        ]);

        const result = await run(groupTools, "canvas_list_my_groups", { include_members: true }, canvas);
        expect(result.structuredContent).toEqual([
            { ...club, id: "8", course_id: null, members_error: expect.stringMatching(/members/) },
            { ...team, members: [{ id: "1", name: "Ali" }, { id: "2", name: "Sam" }] },
        ]);
        expect(result.content[0]?.text).not.toMatch(/private@example|login123|sis456/);
        expect(calls.map((call) => call.url).sort()).toEqual([
            groups, `${groups}&page=2`, `${API}/groups/8/users?per_page=100`, roster, `${roster}&page=2`,
        ].sort());
    });
});
