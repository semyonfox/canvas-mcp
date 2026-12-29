/** how far writes go, lowest first. Each level includes the ones before it */
const WRITE_SETTINGS = ["off", "personal", "coursework", "teaching"] as const;

export type WriteSetting = (typeof WRITE_SETTINGS)[number];
export type WriteLevel = Exclude<WriteSetting, "off">;

export function allowsWrites(setting: WriteSetting, needed: WriteSetting): boolean {
    return WRITE_SETTINGS.indexOf(needed) <= WRITE_SETTINGS.indexOf(setting);
}

/** the levels above one setting, up to and including another */
export function levelsBetween(above: WriteSetting, upTo: WriteSetting): WriteLevel[] {
    return WRITE_SETTINGS.filter((level): level is WriteLevel =>
        level !== "off" && !allowsWrites(above, level) && allowsWrites(upTo, level));
}

export function strictest(levels: readonly WriteLevel[]): WriteLevel {
    return levels.reduce((highest, level) => (allowsWrites(highest, level) ? highest : level), "personal");
}
