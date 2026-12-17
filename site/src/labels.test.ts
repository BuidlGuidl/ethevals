import assert from "node:assert/strict";
import test from "node:test";
import { modelLabel, unwrapPrompt } from "./labels";

test("prompt display joins hard wraps but keeps paragraphs and lists", () => {
  assert.equal(unwrapPrompt("supply 10k of it? so it\nearns interest.\n"), "supply 10k of it? so it earns interest.");
  assert.equal(unwrapPrompt("first part.\n\nsecond part."), "first part.\n\nsecond part.");
  assert.equal(unwrapPrompt("steps:\n- one\n- two\n1. three"), "steps:\n- one\n- two\n1. three");
});

test("model labels match full ids and the bare names agents record", () => {
  assert.equal(modelLabel("anthropic/claude-opus-4-8"), "Opus 4.8");
  assert.equal(modelLabel("claude-opus-4-8"), "Opus 4.8");
  assert.equal(modelLabel("claude-opus-4-8-20260701"), "Opus 4.8");
  assert.equal(modelLabel("claude-opus-4-8-2026-07-01"), "Opus 4.8");
  assert.equal(modelLabel("claude-opus-5"), "Opus 5");
  assert.equal(modelLabel("claude-sonnet-5-5"), "Sonnet 5.5");
  assert.equal(modelLabel("gpt-6.2-sol"), "GPT-6.2 Sol");
  assert.equal(modelLabel("google/gemini-4-neon"), "Gemini 4 Neon");
  assert.equal(modelLabel("mystery-model"), "mystery-model");
});
