import { database, testEnv, seedSession } from "./helpers.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/index.js";
import {
  fetchOfficialDocument,
  researchMessages,
  validateResearch,
  runResearch,
} from "../server/research.js";
import { INTERVIEW_QUESTIONS, INTERVIEW_PROMPT } from "../server/interview.js";

test("research accepts only fixed topics and cannot receive report history, names, or arbitrary URLs", async (t) => {
  const calls = [];
  const app = createApp(
    () => {
      throw new Error("Interview model must not run");
    },
    async (env, topic) => {
      calls.push({ keys: Object.keys(env), topic });
      return { topic, status: "unreviewed" };
    },
  );
  const db = database();
  t.after(() => db.close());
  const env = testEnv(db);
  const owner = await seedSession(db);
  async function post(body) {
    return app.fetch(
      new Request("http://localhost:8787/api/research", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: env.APP_ORIGIN,
          Cookie: owner.cookie,
        },
        body: JSON.stringify(body),
      }),
      env,
    );
  }
  for (const payload of [
    { topic: "interview", report_id: "private-report" },
    { topic: "interview", query: "person profile" },
    { topic: "interview", url: "http://localhost/secret" },
    { topic: "person_lookup" },
  ])
    assert.equal((await post(payload)).status, 400);
  assert.equal(calls.length, 0);
  const result = await post({ topic: "interview" });
  assert.equal(result.status, 200);
  assert.deepEqual(calls, [
    { keys: ["GROQ_API_KEY", "GROQ_MODEL"], topic: "interview" },
  ]);
  assert.ok(!(await result.text()).includes("test-secret"));
});

test("official document fetch uses a fixed URL, blocks redirects, caps size, and records provenance", async () => {
  let observed;
  const source = await fetchOfficialDocument(
    async (url, options) => {
      observed = { url, options };
      return new Response("<article>Original public document</article>", {
        headers: { "Content-Type": "text/html" },
      });
    },
    async () => "Justice Manual ".repeat(30),
  );
  assert.equal(
    observed.url,
    "https://www.justice.gov/jm/jm-1-1000-introduction",
  );
  assert.equal(observed.options.redirect, "manual");
  assert.equal(observed.options.headers.Authorization, undefined);
  assert.match(source.sha256, /^[a-f0-9]{64}$/);
  assert.ok(source.retrieved_at);
  assert.equal(source.retrieval, "live official page");
  await assert.rejects(
    fetchOfficialDocument(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: "http://localhost" },
        }),
    ),
    /could not be retrieved/,
  );
  await assert.rejects(
    fetchOfficialDocument(
      async () =>
        new Response("x", {
          headers: { "Content-Type": "text/html", "Content-Length": "2000000" },
        }),
    ),
    /retrieval limit/,
  );
  await assert.rejects(
    fetchOfficialDocument(
      async () =>
        new Response("x", { headers: { "Content-Type": "text/html" } }),
      async () => "",
    ),
    /format changed/,
  );
});

test("research is cited, unreviewed, and does not silently substitute cached data on fetch failure", async (t) => {
  const reference = {
    id: "JMINTRO",
    text: "Justice Manual is policy.",
    url: "https://www.justice.gov/jm/jm-1-1000-introduction",
  };
  let payload;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    payload = JSON.parse(options.body);
    return Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              summary: "Assess source quality [ICD203].",
              questions: ["What did you observe?"],
              limitations: "Not legal authorization.",
              citations: ["ICD203"],
            }),
          },
        },
      ],
    });
  });
  const output = await runResearch(
    { GROQ_API_KEY: "test" },
    "interview",
    async () => reference,
  );
  assert.equal(output.status, "unreviewed");
  assert.equal(output.sources.length, 3);
  assert.equal(payload.model, "openai/gpt-oss-120b");
  assert.throws(
    () =>
      validateResearch(
        {
          summary: "Unknown [FAKE]",
          questions: [],
          limitations: "",
          citations: ["ICD203"],
        },
        output.sources,
      ),
    /unknown reference/,
  );
  const fallback = await runResearch(
    { GROQ_API_KEY: "test" },
    "scope",
    async () => {
      throw new Error("offline");
    },
  );
  assert.match(fallback.warning, /current changes have not been verified/);
  assert.equal(fallback.sources.at(-1).retrieval, "dated repository snapshot");
});

test("interview guide distinguishes allegations from facts and asks about contradictory evidence", () => {
  assert.equal(INTERVIEW_QUESTIONS.length, 8);
  assert.ok(
    INTERVIEW_QUESTIONS.some((q) => q.question.includes("contradicts")),
  );
  assert.ok(
    INTERVIEW_PROMPT.includes(
      "without treating the allegation as an established crime",
    ),
  );
  const messages = researchMessages("interview", []);
  assert.ok(messages[0].content.includes("no report history"));
  assert.throws(
    () => researchMessages("people", []),
    /supported public-document/,
  );
});
