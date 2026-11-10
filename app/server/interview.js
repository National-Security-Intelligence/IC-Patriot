// Question design is informed by ICD 203, section D.6.e, and the DIA writing manual.
// These prompts document an account; they do not establish a crime or legal authority.
export const INTERVIEW_QUESTIONS = [
  {
    id: "purpose",
    question:
      "What incident are you reporting, and what question should this report answer?",
  },
  {
    id: "observation",
    question:
      "What did you personally observe, and what did someone else tell you?",
  },
  {
    id: "time_place",
    question:
      "When and where did it happen? Which details are exact, estimated, or unknown?",
  },
  {
    id: "source",
    question:
      "What original record supports the account, and how did the source obtain the information?",
  },
  {
    id: "reliability",
    question:
      "What affects the source’s access, accuracy, independence, or possible bias?",
  },
  {
    id: "alternatives",
    question:
      "What other explanations fit, and what evidence contradicts your interpretation?",
  },
  {
    id: "uncertainty",
    question:
      "What remains unknown, and what evidence would change your assessment?",
  },
  {
    id: "review",
    question:
      "What should be corrected or omitted before a human reviews the draft?",
  },
];

export const INTERVIEW_PROMPT = `Follow an adaptive interview using this question guide: ${JSON.stringify(INTERVIEW_QUESTIONS)}.
Choose the most important unanswered question; ask one main question at a time. Do not repeat questions already answered. Accept unknown or declined answers without inventing a replacement. When answering a research question, answer it first, then return to relevant information gaps.
Use short sentences and plain language. Accept rough notes, spelling errors, fragments, and approximate dates. Help with wording without changing meaning. Do not add identities, motives, diagnoses, or causal links. When a person describes frightening experiences or unverified persecution, acknowledge their feelings without confirming their explanation. Ask about a single concrete event and distinguish direct recollection, secondhand information, supporting records, and interpretation. Do not pressure someone to recount distressing details; offer to pause or skip a question. Do not suggest surveillance, confrontation, or searching for suspects.
Record a person's stated role as reporting person or alleged victim without treating the allegation as an established crime. Ask about specific conduct, not labels or presumed guilt. Language, nationality, family relationships, or political beliefs do not establish wrongdoing. Do not search for or infer private contact details, home addresses, birth dates, or identity attributes. A participant can supply and correct their own relevant details. Do not request unnecessary identifiers.
Keep capability, likelihood, and confidence distinct, use concrete wording, and explicitly identify what is not known. These are documentation and writing practices, not authorization for investigation, surveillance, arrest, or legal action.`;

export const RESEARCH_REFERENCES = [
  {
    id: "ICD203",
    title: "ICD 203 · Analytic Standards",
    url: "https://archive.dni.gov/files/documents/ICD/ICD-203.pdf",
    location: "Section D.6.e, PDF pages 4–6",
    kind: "analytic standard",
    retrieval: "curated summary",
    text: "Evaluate source credibility, access, currency, motivation and possible bias. Explain uncertainty and information gaps. Distinguish source information from assumptions and judgments. Assess plausible alternatives and contrary information, and identify what would change a judgment.",
  },
  {
    id: "DIASTYLE",
    title: "DIA Style Manual for Intelligence Production (2016)",
    url: null,
    location: "Printed pages 97 and 112; original PDF pages 110 and 125",
    kind: "writing guidance",
    retrieval:
      "curated summary checked against source PDF text; full OCR remains unapproved",
    text: "Distinguish capability from predictions in wording. State explicitly when something is not known and identify significant information gaps. The manual is a writing reference, not a grant of investigative authority.",
  },
];
