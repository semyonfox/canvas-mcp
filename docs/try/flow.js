"use strict";

(() => {
    const flow = document.getElementById("flow");
    const replay = document.getElementById("replay");
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const find = selector => [...flow.querySelectorAll(selector)];
    const ease = "cubic-bezier(.3, .7, .2, 1)";
    const appear = [{ opacity: 0 }, { opacity: 1 }];
    const rise = [{ opacity: 0, transform: "translateY(.6rem)" }, { opacity: 1, transform: "none" }];
    const label = replay.querySelector("span");
    let run;

    function splitWords(node) {
        for (const child of [...node.childNodes]) {
            if (child.nodeType === Node.ELEMENT_NODE) splitWords(child);
            else child.replaceWith(...child.textContent.split(/(?<=\s)/).map(word => {
                const span = document.createElement("i");
                span.textContent = word;
                return span;
            }));
        }
    }

    function carry(from, to, delay) {
        const start = from.getClientRects()[0];
        const end = to.getClientRects()[0];
        const origin = flow.getBoundingClientRect();
        const { fontFamily, fontSize, fontWeight, color, backgroundColor } = getComputedStyle(from);
        const ghost = document.createElement("span");
        ghost.className = "ghost";
        ghost.textContent = from.textContent;
        ghost.setAttribute("aria-hidden", "true");
        Object.assign(ghost.style, {
            fontFamily, fontSize, fontWeight, color, backgroundColor,
            left: start.left - origin.left + "px",
            top: start.top - origin.top + "px",
            height: start.height + "px",
            lineHeight: start.height + "px",
        });
        flow.append(ghost);
        const across = end.left - start.left + (end.width - start.width) / 2;
        const down = end.top - start.top + (end.height - start.height) / 2;
        const move = `translate(${across}px, ${down}px)`;
        return ghost.animate([
            { opacity: 0, transform: "none" },
            { opacity: 1, transform: "none", offset: .1 },
            { opacity: 1, transform: move, offset: .8 },
            { opacity: 0, transform: move },
        ], { duration: 750, delay, easing: "ease-in-out", fill: "both" });
    }

    // the page is the finished picture and every animation runs towards it, so cancelling is always safe
    function stage() {
        const steps = [".ask", ".call", ".data", ".read", ".reply"].map(selector => ({
            panel: flow.querySelector(selector + " .panel, " + selector + " .bubble"),
            animations: [],
            carried: [],
        }));
        const [ask, call, data, read, reply] = steps;
        const add = (step, element, frames, delay, duration = 350) => {
            const animation = element.animate(frames, { delay, duration, easing: ease, fill: "backwards" });
            animation.pause();
            step.animations.push(animation);
        };
        const send = (step, name, delay) => {
            const to = flow.querySelector(`[data-to="${name}"]`);
            step.carried.push([flow.querySelector(`[data-from="${name}"]`), to, delay]);
            add(step, to, appear, delay + 550, 200);
        };

        const words = find(".bubble i");
        words.forEach((word, index) => add(ask, word, appear, 200 + index * 90, 60));
        add(ask, ask.panel, [
            { transform: "translateY(1rem)", backgroundColor: "transparent", boxShadow: "inset 0 0 0 1px var(--edge)" },
            { transform: "none", boxShadow: "inset 0 0 0 1px transparent" },
        ], 400 + words.length * 90);

        add(call, call.panel.firstElementChild, rise, 0);
        send(call, "tool", 350);
        send(call, "days", 800);

        for (const bracket of find(".data .open, .data .close")) add(data, bracket, appear, 100);
        find(".data .item").forEach((item, index) => add(data, item, rise, 200 + index * 220));

        find(".read .item").forEach((item, index) => {
            const delay = 250 + index * 850;
            add(read, item, appear, delay, 200);
            add(read, item.querySelector(".subject"), [{ opacity: 0, transform: "scale(.5)" }, {}], delay);
            for (const [order, field] of ["title", "course", "due"].entries()) send(read, field + (index + 1), delay + order * 110);
            add(read, item.querySelector("time span"), appear, delay + 770, 200);
        });
        read.carried.push([flow.querySelector('[data-from="status1"]'), flow.querySelector('[data-to="status1"]'), 580]);

        add(reply, flow.querySelector(".reply .open"), appear, 250);
        find(".reply .item").forEach((item, index) => {
            const delay = 700 + index * 850;
            add(reply, item, appear, delay + 200);
            item.querySelectorAll("[data-to]").forEach((value, order) => send(reply, value.dataset.to, delay + order * 150));
        });
        return steps;
    }

    function reached(element, signal) {
        return new Promise(resolve => {
            const observer = new IntersectionObserver(([entry]) => {
                if (entry.isIntersecting) done();
            }, { rootMargin: "99999px 0px -20%" });
            const done = () => {
                observer.disconnect();
                resolve();
            };
            signal.addEventListener("abort", done);
            observer.observe(element);
        });
    }

    function stopped() {
        run = undefined;
        label.textContent = "Play again";
    }

    async function play() {
        if (still.matches) return;
        const { signal } = run = new AbortController();
        label.textContent = "Skip animation";
        const steps = stage();
        const ghosts = [];
        signal.addEventListener("abort", () => {
            for (const animation of [...steps.flatMap(step => step.animations), ...ghosts]) animation.cancel();
            for (const ghost of find(".ghost")) ghost.remove();
            stopped();
        });
        for (const step of steps) {
            await reached(step.panel, signal);
            if (signal.aborted) return;
            if (step.panel.getBoundingClientRect().bottom < 0) {
                for (const animation of step.animations) animation.cancel();
                continue;
            }
            const flying = step.carried.map(args => carry(...args));
            ghosts.push(...flying);
            for (const animation of step.animations) animation.play();
            await Promise.allSettled([...step.animations, ...flying].map(animation => animation.finished));
            for (const animation of flying) animation.effect.target.remove();
            if (signal.aborted) return;
        }
        stopped();
    }

    splitWords(flow.querySelector(".bubble"));
    replay.hidden = still.matches;
    replay.addEventListener("click", () => run ? run.abort() : play());
    still.addEventListener("change", () => {
        replay.hidden = still.matches;
        if (still.matches) run?.abort();
    });
    let width = innerWidth;
    addEventListener("resize", () => {
        if (width !== innerWidth) run?.abort();
        width = innerWidth;
    });
    addEventListener("beforeprint", () => run?.abort());
    play();
})();
