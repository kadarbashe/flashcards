/**
 * Learn's rules on their own: the order of tasks, grading typed answers, the
 * questions, and reading what the AI sends back.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  blankOut,
  checkTyped,
  clampNewWords,
  decoysFor,
  DEFAULT_NEW_WORDS,
  editDistance,
  fillQuestion,
  hideWord,
  MAX_NEW_WORDS,
  MIN_NEW_WORDS,
  MISUSE_CANDIDATES,
  nextTask,
  normalizeAnswer,
  parseCheck,
  parseExample,
  parseLesson,
  parseVerdicts,
  partOfSpeech,
  pickNext,
  realMisuses,
  revealsAnswer,
  sentenceProblem,
  splitAround,
  spotQuestion,
  typePrompt,
  wordsToPick,
  type Example,
  type SessionWord,
} from "@/lib/learn";

/** Always the first choice: shuffles leave things where they are. */
const keep = () => 0.999_999;

const ANNEX: Example[] = [
  { text: "Russia annexed the region in 2014.", form: "annexed" },
  { text: "They plan to annex the land next year.", form: "annex" },
  { text: "Will the city annex the farms nearby?", form: "annex" },
];

describe("the day's words", () => {
  it("keeps the daily limit between its bounds", () => {
    assert.equal(clampNewWords(1), MIN_NEW_WORDS);
    assert.equal(clampNewWords(99), MAX_NEW_WORDS);
    assert.equal(clampNewWords(7.4), 7);
    assert.equal(clampNewWords(Number.NaN), DEFAULT_NEW_WORDS);
  });

  it("picks only what today still lacks", () => {
    assert.equal(wordsToPick(5, 0), 5);
    assert.equal(wordsToPick(5, 3), 2);
    assert.equal(wordsToPick(5, 8), 0);
  });
});

describe("the order of tasks", () => {
  it("names the first task not passed", () => {
    assert.equal(nextTask([]), "meet");
    assert.equal(nextTask(["meet", "fill"]), "spot");
    assert.equal(nextTask(["meet", "fill", "spot", "type", "write"]), null);
  });

  it("shows the answer from the second miss", () => {
    assert.equal(revealsAnswer(1), false);
    assert.equal(revealsAnswer(2), true);
  });

  const word = (id: string, passed: string[], lastSeen: number | null = null): SessionWord => ({
    id,
    passed,
    lastSeen,
  });

  it("does one task for every word before the next task", () => {
    assert.equal(pickNext([word("a", ["meet"], 1), word("b", [], 0)]), "b");
    assert.equal(pickNext([word("a", ["meet"], 0), word("b", ["meet", "fill"], 1)]), "a");
  });

  it("goes in list order the first time round", () => {
    assert.equal(pickNext([word("a", []), word("b", []), word("c", [])]), "a");
  });

  it("puts a missed task behind the other words", () => {
    // a was just missed (seen last); b and c were seen before it.
    const words = [word("a", ["meet"], 6), word("b", ["meet"], 2), word("c", ["meet"], 3)];
    assert.equal(pickNext(words), "b");
    assert.equal(pickNext([word("a", ["meet"], 6), word("c", ["meet"], 3)]), "c");
  });

  it("brings a missed task back only after every other word has had a turn", () => {
    // e was last in the round and missed Fill the gap; the others passed it.
    const passed = ["meet", "fill"];
    const words = [
      word("a", passed, 7),
      word("b", passed, 8),
      word("c", passed, 9),
      word("d", passed, 10),
      word("e", ["meet"], 11),
    ];
    assert.equal(pickNext(words), "a");
    assert.equal(pickNext([word("d", passed, 10), word("e", ["meet"], 11)]), "d");
  });

  it("brings the last word left straight back", () => {
    assert.equal(pickNext([word("a", ["meet"], 4)]), "a");
  });

  it("is done when every word has passed everything", () => {
    const all = ["meet", "fill", "spot", "type", "write"];
    assert.equal(pickNext([word("a", all), word("b", all)]), null);
    assert.equal(pickNext([]), null);
  });
});

describe("typed answers", () => {
  it("ignore case, accents, apostrophes and punctuation", () => {
    assert.equal(normalizeAnswer("  Well-Known! "), "well known");
    assert.equal(normalizeAnswer("Café"), "cafe");
    assert.equal(normalizeAnswer("don’t"), "dont");
  });

  it("counts edits", () => {
    assert.equal(editDistance("annex", "annex"), 0);
    assert.equal(editDistance("annex", "anex"), 1);
    assert.equal(editDistance("frank", "blunt"), 4);
  });

  it("takes any accepted form", () => {
    assert.deepEqual(checkTyped("Annexed", ["annex", "annexed"]), { result: "right", answer: "annexed" });
    assert.deepEqual(checkTyped("step  up", ["step up"]), { result: "right", answer: "step up" });
  });

  it("forgives one wrong letter in a word of five letters or more", () => {
    assert.deepEqual(checkTyped("instantanous", ["instantaneous"]), {
      result: "close",
      answer: "instantaneous",
    });
    assert.deepEqual(checkTyped("anex", ["annex"]), { result: "close", answer: "annex" });
  });

  it("does not forgive short words or two mistakes", () => {
    assert.equal(checkTyped("fank", ["frank"]).result, "close");
    assert.equal(checkTyped("cub", ["curb"]).result, "wrong");
    assert.equal(checkTyped("anxe", ["annex"]).result, "wrong");
  });

  it("needs every word of a phrase", () => {
    assert.equal(checkTyped("step", ["step up"]).result, "wrong");
  });

  it("calls an empty answer wrong and names the word", () => {
    assert.deepEqual(checkTyped("   ", ["curb"]), { result: "wrong", answer: "curb" });
  });
});

describe("a sentence of your own", () => {
  it("needs three words and no more than fits", () => {
    assert.equal(sentenceProblem(""), "Write a sentence first.");
    assert.match(sentenceProblem("Curb it") ?? "", /three words/);
    assert.equal(sentenceProblem("I curb my spending."), null);
    assert.match(sentenceProblem("word ".repeat(80)) ?? "", /under/);
  });
});

describe("finding the word in a sentence", () => {
  it("matches whole words in any case", () => {
    assert.deepEqual(splitAround("Annexed lands were lost.", "annexed"), {
      before: "",
      word: "Annexed",
      after: " lands were lost.",
    });
    assert.equal(splitAround("The annexe is new.", "annex"), null);
  });

  it("matches phrases across extra spaces", () => {
    assert.equal(blankOut("You need to step  up now.", "step up"), "You need to _____ now.");
  });

  it("hides the word in a meaning, longest form first", () => {
    assert.equal(hideWord("To give up means to give in.", ["give", "give up"]), "To _____ means to _____ in.");
  });
});

describe("questions", () => {
  it("reads the part of speech off the meaning", () => {
    assert.equal(partOfSpeech("(Adverb / phrase) In comparison."), "adverb");
    assert.equal(partOfSpeech("(verb) To limit."), "verb");
    assert.equal(partOfSpeech("To limit."), null);
  });

  it("offers words of the same part of speech first, never the word itself", () => {
    const pool = [
      { front: "annex", back: "(Verb) To take." },
      { front: "frank", back: "(Adjective) Honest." },
      { front: "curb", back: "(Verb) To limit." },
      { front: "Curb", back: "(Verb) duplicate" },
      { front: "overnight", back: "(Adverb) During the night." },
    ];
    const decoys = decoysFor({ front: "annex", back: "(Verb) To take." }, pool, keep);
    assert.equal(decoys[0], "curb");
    assert.ok(!decoys.includes("annex"));
    assert.equal(decoys.filter((word) => word.toLowerCase() === "curb").length, 1);
  });

  it("makes a gap in a different sentence after a miss", () => {
    const first = fillQuestion("annex", ANNEX, ["curb", "frank", "deviate"], 0, keep);
    const second = fillQuestion("annex", ANNEX, ["curb", "frank", "deviate"], 1, keep);
    assert.equal(first?.sentence, "Russia _____ the region in 2014.");
    assert.equal(second?.sentence, "They plan to _____ the land next year.");
    assert.equal(first?.answer, "annex");
    assert.equal(first?.options.length, 4);
    assert.ok(first?.options.includes("annex"));
  });

  it("has no Fill question when no sentence holds the word", () => {
    assert.equal(fillQuestion("annex", [{ text: "Nothing here.", form: "annex" }], ["curb"], 0), null);
  });

  it("sets a right sentence against a wrong one", () => {
    const question = spotQuestion(ANNEX, ["She annexed her friend a gift."], 0, keep);
    assert.ok(question);
    assert.equal(question.sentences.length, 2);
    assert.equal(question.sentences[question.answer], ANNEX[1].text);
    assert.equal(spotQuestion(ANNEX, [], 0), null);
  });

  it("asks for the word from its meaning, then from a sentence", () => {
    const first = typePrompt("annex", "(Verb) To annex is to take land.", ANNEX, 0);
    assert.equal(first.kind, "meaning");
    assert.equal(first.text, "To _____ is to take land.");
    assert.equal(first.label, "Verb");
    assert.deepEqual(first.accepted, ["annex", "annexed"]);

    const second = typePrompt("annex", "(Verb) To take land.", ANNEX, 1);
    assert.equal(second.kind, "sentence");
    assert.equal(second.text, "Russia _____ the region in 2014.");
    assert.deepEqual(second.accepted, ["annexed", "annex"]);
  });
});

describe("what the AI sends back", () => {
  const lesson = {
    examples: [
      { text: "Russia annexed the region.", form: "annexed" },
      { text: "Russia annexed the region.", form: "annexed" },
      { text: "They will annex the farms.", form: "annexes" },
      { text: "No word in this one.", form: "annex" },
    ],
    misuses: ["She annexed a sandwich for lunch.", ""],
    partners: ["annex territory", "annex territory", ""],
    confuseWith: { word: "attach", note: "Attach joins things; annex takes control of land." },
  };

  it("keeps sentences that hold the word, once each", () => {
    const parsed = parseLesson(JSON.stringify(lesson), "annex");
    assert.ok(parsed);
    assert.deepEqual(parsed.examples, [
      { text: "Russia annexed the region.", form: "annexed" },
      { text: "They will annex the farms.", form: "annex" },
    ]);
    assert.deepEqual(parsed.misuses, ["She annexed a sandwich for lunch."]);
    assert.deepEqual(parsed.partners, ["annex territory"]);
    assert.equal(parsed.confuseWith?.word, "attach");
  });

  it("reads JSON in a code fence", () => {
    assert.ok(parseLesson("```json\n" + JSON.stringify(lesson) + "\n```", "annex"));
  });

  it("gives up without two sentences and a wrong one", () => {
    assert.equal(parseLesson(JSON.stringify({ ...lesson, misuses: [] }), "annex"), null);
    assert.equal(parseLesson(JSON.stringify({ ...lesson, examples: lesson.examples.slice(0, 1) }), "annex"), null);
    assert.equal(parseLesson("not json", "annex"), null);
  });

  it("keeps extra wrong sentences, for the ones checked out later", () => {
    const misuses = ["One annex.", "Two annex.", "Three annex.", "Four annex.", "Five annex."];
    const parsed = parseLesson(JSON.stringify({ ...lesson, misuses }), "annex");
    assert.deepEqual(parsed?.misuses, misuses.slice(0, MISUSE_CANDIDATES));
  });

  it("reads the check of the wrong sentences, one verdict each", () => {
    assert.deepEqual(parseVerdicts(JSON.stringify({ correct: [true, false] }), 2), [true, false]);
    assert.equal(parseVerdicts(JSON.stringify({ correct: [true] }), 2), null, "one missing");
    assert.equal(parseVerdicts(JSON.stringify({ correct: ["no", false] }), 2), null);
    assert.equal(parseVerdicts("not json", 1), null);
  });

  it("keeps only wrong sentences that really are wrong, two at most", () => {
    const misuses = ["right after all", "wrong 1", "wrong 2", "wrong 3"];
    assert.deepEqual(realMisuses(misuses, [true, false, false, false]), ["wrong 1", "wrong 2"]);
    assert.deepEqual(realMisuses(misuses, [true, true, true, true]), []);
  });

  it("drops a look-alike that is the word itself", () => {
    const parsed = parseLesson(JSON.stringify({ ...lesson, confuseWith: { word: "Annex", note: "x" } }), "annex");
    assert.equal(parsed?.confuseWith, null);
  });

  it("reads one new sentence", () => {
    assert.deepEqual(parseExample(JSON.stringify({ text: "We annex it.", form: "annex" }), "annex"), {
      text: "We annex it.",
      form: "annex",
    });
    assert.equal(parseExample(JSON.stringify({ text: "Nothing.", form: "annex" }), "annex"), null);
  });

  it("reads a verdict on a sentence", () => {
    assert.deepEqual(parseCheck(JSON.stringify({ ok: false, fixed: "I curb it.", note: "Use it as a verb." })), {
      ok: false,
      fixed: "I curb it.",
      note: "Use it as a verb.",
    });
    assert.equal(parseCheck(JSON.stringify({ ok: "yes", fixed: "", note: "x" })), null);
    assert.equal(parseCheck(JSON.stringify({ ok: true, fixed: "", note: "" })), null);
  });
});
