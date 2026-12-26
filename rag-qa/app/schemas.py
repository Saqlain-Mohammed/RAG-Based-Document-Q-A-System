"""
Document-type taxonomy (F09) and extraction schemas (F11).

Field definitions are data, not code, so a new document type is a dictionary
entry rather than a new code path. Each field carries a short description that
goes into the extraction prompt — vague field names produce vague extractions.
"""

from __future__ import annotations

# ── F09 taxonomy ─────────────────────────────────────────────────────────────
RESUME = "resume"
JOB_DESCRIPTION = "job_description"
RESEARCH_PAPER = "research_paper"
INVOICE = "invoice"
AGREEMENT_OR_POLICY = "agreement_or_policy"
NOTICE_OR_CIRCULAR = "notice_or_circular"
STUDY_MATERIAL = "study_material"
REPORT = "report"
UNKNOWN = "unknown"

TAXONOMY = [
    RESUME, JOB_DESCRIPTION, RESEARCH_PAPER, INVOICE,
    AGREEMENT_OR_POLICY, NOTICE_OR_CIRCULAR, STUDY_MATERIAL, REPORT, UNKNOWN,
]

TYPE_LABELS = {
    RESUME: "Resume",
    JOB_DESCRIPTION: "Job description",
    RESEARCH_PAPER: "Research paper",
    INVOICE: "Invoice",
    AGREEMENT_OR_POLICY: "Agreement or policy",
    NOTICE_OR_CIRCULAR: "Notice or circular",
    STUDY_MATERIAL: "Study material",
    REPORT: "Report",
    UNKNOWN: "Unknown",
}

TYPE_HINTS = {
    RESUME: "a CV describing one person's education, work history and skills",
    JOB_DESCRIPTION: "an advertisement of a role, its requirements and responsibilities",
    RESEARCH_PAPER: "an academic paper with methodology, results and references",
    INVOICE: "a bill listing amounts, line items and payment terms",
    AGREEMENT_OR_POLICY: "a contract, terms, or organisational policy with rules and clauses",
    NOTICE_OR_CIRCULAR: "an announcement or circular with dates and required actions",
    STUDY_MATERIAL: "teaching material, lecture notes, a textbook chapter or a syllabus",
    REPORT: "an analytical or status report with findings",
}


# ── F11 extraction schemas ───────────────────────────────────────────────────
# `list: True` marks a field whose value is a list of short strings.

EXTRACTION_SCHEMAS: dict[str, list[dict]] = {
    RESUME: [
        {"field": "candidate_name", "label": "Candidate name", "desc": "the person's full name"},
        {"field": "contact", "label": "Contact details", "desc": "email and/or phone number"},
        {"field": "education", "label": "Education", "desc": "degrees, institutions and years", "list": True},
        {"field": "experience", "label": "Experience", "desc": "roles held, employers and dates", "list": True},
        {"field": "skills", "label": "Skills", "desc": "technical and professional skills", "list": True},
        {"field": "projects", "label": "Projects", "desc": "named projects and what they involved", "list": True},
        {"field": "certifications", "label": "Certifications", "desc": "certifications or licences held", "list": True},
    ],
    JOB_DESCRIPTION: [
        {"field": "role", "label": "Role", "desc": "the job title"},
        {"field": "company", "label": "Company", "desc": "the hiring organisation"},
        {"field": "location", "label": "Location", "desc": "where the role is based, including remote status"},
        {"field": "required_skills", "label": "Required skills", "desc": "skills stated as required", "list": True},
        {"field": "preferred_skills", "label": "Preferred skills", "desc": "skills stated as preferred or desirable", "list": True},
        {"field": "experience", "label": "Experience required", "desc": "years or type of experience required"},
        {"field": "responsibilities", "label": "Responsibilities", "desc": "duties of the role", "list": True},
        {"field": "deadline", "label": "Application deadline", "desc": "the closing date for applications"},
    ],
    INVOICE: [
        {"field": "vendor", "label": "Vendor", "desc": "who issued the invoice"},
        {"field": "invoice_number", "label": "Invoice number", "desc": "the invoice reference number"},
        {"field": "date", "label": "Invoice date", "desc": "the date the invoice was issued"},
        {"field": "due_date", "label": "Due date", "desc": "the payment due date"},
        {"field": "currency", "label": "Currency", "desc": "the currency code or symbol used"},
        {"field": "total", "label": "Total", "desc": "the total amount payable"},
        {"field": "line_items", "label": "Line items", "desc": "each billed item with its amount", "list": True},
    ],
    NOTICE_OR_CIRCULAR: [
        {"field": "issuer", "label": "Issuer", "desc": "the organisation or person issuing the notice"},
        {"field": "audience", "label": "Audience", "desc": "who the notice is addressed to"},
        {"field": "dates", "label": "Key dates", "desc": "dates mentioned in the notice", "list": True},
        {"field": "deadlines", "label": "Deadlines", "desc": "dates by which something must be done", "list": True},
        {"field": "requirements", "label": "Requirements", "desc": "conditions that must be met", "list": True},
        {"field": "action_items", "label": "Action items", "desc": "what the reader must do", "list": True},
    ],
    AGREEMENT_OR_POLICY: [
        {"field": "parties", "label": "Parties", "desc": "the organisations or people bound by it", "list": True},
        {"field": "effective_date", "label": "Effective date", "desc": "when it takes effect"},
        {"field": "scope", "label": "Scope", "desc": "who and what it applies to"},
        {"field": "key_obligations", "label": "Key obligations", "desc": "what each party must do", "list": True},
        {"field": "eligibility", "label": "Eligibility", "desc": "who qualifies under it", "list": True},
        {"field": "termination", "label": "Termination", "desc": "how it can be ended"},
    ],
    RESEARCH_PAPER: [
        {"field": "title", "label": "Title", "desc": "the paper's title"},
        {"field": "authors", "label": "Authors", "desc": "the listed authors", "list": True},
        {"field": "objective", "label": "Objective", "desc": "the research question or aim"},
        {"field": "methodology", "label": "Methodology", "desc": "how the research was conducted"},
        {"field": "findings", "label": "Key findings", "desc": "the main results", "list": True},
        {"field": "limitations", "label": "Limitations", "desc": "limitations the authors acknowledge", "list": True},
    ],
    REPORT: [
        {"field": "title", "label": "Title", "desc": "the report's title"},
        {"field": "period", "label": "Period covered", "desc": "the time period the report covers"},
        {"field": "key_findings", "label": "Key findings", "desc": "the main findings", "list": True},
        {"field": "recommendations", "label": "Recommendations", "desc": "recommended actions", "list": True},
    ],
    STUDY_MATERIAL: [
        {"field": "subject", "label": "Subject", "desc": "the subject area"},
        {"field": "topics", "label": "Topics covered", "desc": "the topics taught", "list": True},
        {"field": "key_terms", "label": "Key terms", "desc": "important defined terms", "list": True},
        {"field": "learning_objectives", "label": "Learning objectives", "desc": "what the learner should be able to do", "list": True},
    ],
}

# A document whose type is unknown still deserves useful extraction, so it gets
# a generic schema rather than nothing.
GENERIC_SCHEMA = [
    {"field": "title", "label": "Title", "desc": "the document's title or heading"},
    {"field": "purpose", "label": "Purpose", "desc": "what this document is for"},
    {"field": "key_points", "label": "Key points", "desc": "the most important points", "list": True},
    {"field": "dates", "label": "Dates mentioned", "desc": "any dates or deadlines", "list": True},
    {"field": "parties", "label": "People or organisations", "desc": "named people or organisations", "list": True},
]


def schema_for(doc_type: str) -> list[dict]:
    return EXTRACTION_SCHEMAS.get(doc_type, GENERIC_SCHEMA)


def schema_key_for(doc_type: str) -> str:
    return doc_type if doc_type in EXTRACTION_SCHEMAS else "generic"
