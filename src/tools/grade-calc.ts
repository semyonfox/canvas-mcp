// a local approximation of Canvas's course grade, used for breakdowns and
// what-if questions; Canvas stays the authority when it exposes a total

export interface GradeItem {
    id: string;
    name: string;
    points_possible: number;
    /** null while ungraded or unposted */
    score: number | null;
    excused: boolean;
}

export interface GradeGroup {
    id: string;
    name: string;
    weight: number;
    drop_lowest: number;
    drop_highest: number;
    never_drop: ReadonlySet<string>;
    items: GradeItem[];
}

export interface GroupResult {
    id: string;
    name: string;
    weight: number;
    earned: number;
    possible: number;
    percent: number | null;
    dropped: string[];
}

interface CountedItem {
    item: GradeItem;
    score: number;
}

// Canvas judges a drop by its effect on the group percentage, so a small bad score can stay while
// a big average one goes. Ranking by score - q * points finds the best (or worst) subset once q
// reaches that subset's own ratio, which is the search Canvas runs in lib/grade_calculator.rb
function keepBy(want: "best" | "worst", droppable: CountedItem[], fixed: CountedItem[], count: number): CountedItem[] {
    if (droppable.length <= count) return droppable;
    const sign = want === "best" ? -1 : 1;
    const margin = ({ item, score }: CountedItem, q: number) => score - q * item.points_possible;
    // on a tie keep the work worth more points, so a 0-point item cannot leave the group without a grade
    const pick = (q: number) => [...droppable]
        .sort((a, b) => sign * (margin(a, q) - margin(b, q)) || b.item.points_possible - a.item.points_possible)
        .slice(0, count);

    const all = [...droppable, ...fixed];
    const pointed = all.filter(({ item }) => item.points_possible > 0);
    if (pointed.length === 0) return pick(0);
    const ratios = pointed.map(({ item, score }) => score / item.points_possible);
    let low = Math.min(...ratios);
    let high = Math.max(...ratios);
    if (pointed.length < all.length) {
        // points on 0-point work can lift a group past its best ratio, so use Canvas's bound
        const possible = pointed.reduce((sum, { item }) => sum + item.points_possible, 0);
        const pointedScore = pointed.reduce((sum, { score }) => sum + score, 0);
        const bonus = all.reduce((sum, { score }) => sum + score, 0) - pointedScore;
        high = (Math.max(possible, pointedScore) + bonus) / possible;
    }
    let kept = droppable;
    for (let pass = 0; pass === 0 || (pass < 60 && high - low > 1e-12); pass++) {
        const q = (low + high) / 2;
        kept = pick(q);
        if ([...kept, ...fixed].reduce((sum, entry) => sum + margin(entry, q), 0) < 0) high = q;
        else low = q;
    }
    return kept;
}

function applyDropRules(group: GradeGroup, counted: CountedItem[]): CountedItem[] {
    const fixed = counted.filter(({ item }) => group.never_drop.has(item.id));
    const droppable = counted.filter(({ item }) => !group.never_drop.has(item.id));
    // with too few scores Canvas keeps one droppable score and then ignores the drop-highest rule
    const dropLowest = Math.min(group.drop_lowest, Math.max(droppable.length - 1, 0));
    const dropHighest = dropLowest + group.drop_highest < droppable.length ? group.drop_highest : 0;
    const withoutLowest = keepBy("best", droppable, fixed, droppable.length - dropLowest);
    return [...keepBy("worst", withoutLowest, fixed, withoutLowest.length - dropHighest), ...fixed];
}

// Canvas's current score omits ungraded work, while its final score counts it as zero
export function scoreGroup(group: GradeGroup, fill: number | undefined): GroupResult {
    const counted = group.items.flatMap((item): CountedItem[] => {
        if (item.excused) return [];
        if (item.score !== null) return [{ item, score: item.score }];
        return fill === undefined ? [] : [{ item, score: fill * item.points_possible }];
    });

    const kept = applyDropRules(group, counted);
    const earned = kept.reduce((sum, { score }) => sum + score, 0);
    const possible = kept.reduce((sum, { item }) => sum + item.points_possible, 0);
    return {
        id: group.id,
        name: group.name,
        weight: group.weight,
        earned,
        possible,
        percent: possible > 0 ? (earned / possible) * 100 : null,
        dropped: counted.filter((entry) => !kept.includes(entry)).map(({ item }) => item.name),
    };
}

export function courseScore(groups: GradeGroup[], weighted: boolean, fill: number | undefined): number | null {
    const results = groups.map((group) => scoreGroup(group, fill));
    if (!weighted) {
        const possible = results.reduce((sum, result) => sum + result.possible, 0);
        const earned = results.reduce((sum, result) => sum + result.earned, 0);
        return possible > 0 ? (earned / possible) * 100 : null;
    }
    const included = results.filter((result) => result.percent !== null);
    const totalWeight = included.reduce((sum, result) => sum + result.weight, 0);
    if (totalWeight <= 0) return null;
    // like Canvas, weights above 100 (extra credit groups) are summed as given, not rescaled
    const weightedSum = included.reduce((sum, result) => sum + result.weight * (result.percent ?? 0), 0);
    return weightedSum / Math.min(totalWeight, 100);
}

/**
 * average on ungraded work that reaches the target, or null when nothing left counts.
 * 0 is already secured, above 1 needs extra credit and Infinity means no score gets there
 */
export function neededOnRemaining(groups: GradeGroup[], weighted: boolean, target: number): number | null {
    const remaining = groups.some((group) =>
        (!weighted || group.weight > 0) &&
        group.items.some((item) => !item.excused && item.score === null && item.points_possible > 0));
    if (!remaining) return null;
    const reaches = (fill: number) => (courseScore(groups, weighted, fill) ?? -Infinity) >= target - 1e-9;

    // the assumed average can change which work is dropped, so the score is not a straight line in it
    if (reaches(0)) return 0;
    let high = 1;
    while (!reaches(high)) {
        high *= 2;
        if (high > 1e6) return Infinity;
    }
    let low = high === 1 ? 0 : high / 2;
    while (high - low > 1e-7) {
        const middle = (low + high) / 2;
        if (reaches(middle)) high = middle;
        else low = middle;
    }
    return high;
}
