"use strict";

const demo = byId("demo");
const questions = demo.querySelectorAll("#prompts button");
const answers = demo.querySelectorAll(".talk");

function choose(value) {
    for (const button of questions) button.setAttribute("aria-pressed", String(button.value === value));
    for (const answer of answers) answer.hidden = answer.id !== value;
}

for (const button of questions) {
    button.addEventListener("click", () => {
        demo.dataset.asked = "";
        choose(button.value);
        byId("shown").textContent = "Showing the answer to: " + button.textContent;
    });
}

choose("due");
demo.dataset.ready = "";
