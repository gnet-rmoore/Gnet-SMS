import { AMERICAN_PLAN_MARKER, BRITISH_PLAN_MARKER, LIBERIAN_PLAN_MARKER, NIGERIAN_PLAN_MARKER } from "./utils";

export type LessonPlanFormatKey = "AMERICAN_HUNTER" | "BRITISH_DAILY" | "NIGERIAN_LESSON_NOTE" | "LIBERIAN_DAILY";

export type FieldDef = {
  key: string;
  label: string;
  placeholder?: string;
  type?: "text" | "textarea" | "list";
  required?: boolean;
  hint?: string;
  rows?: number;
  span?: 2;
};

export type SectionDef = { id: string; title: string; hint?: string; fields: FieldDef[] };

export type FormatConfig = {
  key: LessonPlanFormatKey;
  marker: string;
  title: string;
  subtitle: string;
  sections: SectionDef[];
  objectiveKeys: string[];
  activityKeys: string[];
  materialsKey?: string;
  assessmentKey?: string;
  differentiationKey?: string;
  homeworkKey?: string;
  reflectionKey?: string;
  standardsKey?: string;
};

export const LIBERIAN_CONFIG: FormatConfig = {
  key: "LIBERIAN_DAILY",
  marker: LIBERIAN_PLAN_MARKER,
  title: "Liberian daily lesson plan",
  subtitle: "Competency-based daily plan (initiating, developmental, evaluation).",
  sections: [
    { id: "admin", title: "Lesson details", hint: "Basic class information.", fields: [
      { key: "markingPeriodWeek", label: "Marking period / week", placeholder: "e.g. Period 2, Week 3", type: "text" },
      { key: "competency", label: "Competency (recommended)", placeholder: "Curriculum competency this lesson builds", type: "textarea", rows: 2, span: 2 },
      { key: "instructionalObjectives", label: "Instructional objectives (required)", placeholder: "Upon completion of the lesson, students should be able to...", type: "list", required: true, span: 2, hint: "Write clear, observable objectives." },
    ]},
    { id: "prep", title: "Preparation", hint: "Materials and approach.", fields: [
      { key: "teachingAids", label: "Teaching aids / materials", placeholder: "Chalkboard, factor cards, local materials...", type: "list" },
      { key: "teachingMethods", label: "Teaching methods", placeholder: "Discussion, demonstration, group work...", type: "text" },
    ]},
    { id: "lesson", title: "Lesson steps", hint: "What happens during the lesson.", fields: [
      { key: "initiatingActivities", label: "Initiating activities (required)", placeholder: "Opening that draws on what students know...", type: "textarea", rows: 3, required: true, span: 2 },
      { key: "developmentalActivities", label: "Developmental activities (required)", placeholder: "Main teaching: what teacher and students do...", type: "textarea", rows: 5, required: true, span: 2 },
      { key: "summaryConclusion", label: "Summary / conclusion", placeholder: "Key points students should remember...", type: "textarea", rows: 3, span: 2 },
    ]},
    { id: "assessment", title: "Assessment & follow-up", hint: "Check learning and plan support.", fields: [
      { key: "evaluation", label: "Evaluation (required)", placeholder: "How will you check each objective?", type: "textarea", rows: 3, required: true, span: 2 },
      { key: "assignment", label: "Assignment / homework", placeholder: "Reading or exercise, with pages...", type: "textarea", rows: 2 },
      { key: "learnerSupport", label: "Learner support (recommended)", placeholder: "Help for slower and faster learners...", type: "textarea", rows: 2 },
      { key: "remarks", label: "Teacher remarks (after lesson)", placeholder: "Successes and challenges...", type: "textarea", rows: 2, span: 2 },
    ]},
  ],
  objectiveKeys: ["instructionalObjectives"],
  activityKeys: ["initiatingActivities", "developmentalActivities", "summaryConclusion"],
  materialsKey: "teachingAids",
  assessmentKey: "evaluation",
  differentiationKey: "learnerSupport",
  homeworkKey: "assignment",
  reflectionKey: "remarks",
  standardsKey: "competency",
};

export const AMERICAN_CONFIG: FormatConfig = {
  key: "AMERICAN_HUNTER",
  marker: AMERICAN_PLAN_MARKER,
  title: "American lesson plan (Hunter / backward design)",
  subtitle: "Standards-aligned direct instruction with practice and exit ticket.",
  sections: [
    { id: "goals", title: "Standards & goals", fields: [
      { key: "standard", label: "Standard", placeholder: "State/district standard code and text", type: "textarea", rows: 2, span: 2 },
      { key: "objective", label: "Objective (required)", placeholder: "Students will be able to...", type: "list", required: true, span: 2 },
      { key: "evidenceOfLearning", label: "Evidence of learning (required)", placeholder: "How will you know the objective is met?", type: "textarea", rows: 2, required: true, span: 2 },
      { key: "materials", label: "Materials / technology", placeholder: "Resources, tools, technology...", type: "list" },
    ]},
    { id: "lesson", title: "Lesson sequence", hint: "Hook, teach, practice, close.", fields: [
      { key: "anticipatorySet", label: "Anticipatory set / hook", placeholder: "Short hook linked to prior learning...", type: "textarea", rows: 2, span: 2 },
      { key: "inputModeling", label: "Input and modeling (required)", placeholder: "New content and a worked example...", type: "textarea", rows: 4, required: true, span: 2 },
      { key: "checkUnderstanding", label: "Check for understanding", placeholder: "Questions or quick response...", type: "textarea", rows: 2 },
      { key: "guidedPractice", label: "Guided practice (required)", placeholder: "Practice with teacher support...", type: "textarea", rows: 3, required: true },
      { key: "closure", label: "Closure / exit ticket", placeholder: "Summary or exit ticket...", type: "textarea", rows: 2 },
      { key: "independentPractice", label: "Independent practice / homework", placeholder: "Classwork or homework...", type: "textarea", rows: 2 },
    ]},
    { id: "support", title: "Support & reflection", fields: [
      { key: "differentiation", label: "Differentiation / access", placeholder: "Support, extension, language and access needs...", type: "textarea", rows: 3, span: 2 },
      { key: "reflection", label: "Teacher reflection (after lesson)", placeholder: "What to change next time...", type: "textarea", rows: 2, span: 2 },
    ]},
  ],
  objectiveKeys: ["objective"],
  activityKeys: ["anticipatorySet", "inputModeling", "checkUnderstanding", "guidedPractice", "closure", "independentPractice"],
  materialsKey: "materials",
  assessmentKey: "evidenceOfLearning",
  differentiationKey: "differentiation",
  homeworkKey: "independentPractice",
  reflectionKey: "reflection",
  standardsKey: "standard",
};

export const BRITISH_CONFIG: FormatConfig = {
  key: "BRITISH_DAILY",
  marker: BRITISH_PLAN_MARKER,
  title: "British (England) lesson plan",
  subtitle: "Objective, success criteria, starter-main-plenary, adaptation and assessment.",
  sections: [
    { id: "goals", title: "Lesson intent", fields: [
      { key: "placeInSequence", label: "Place in sequence", placeholder: "What came before and what follows", type: "textarea", rows: 2, span: 2 },
      { key: "learningObjective", label: "Learning objective (required)", placeholder: "We are learning to...", type: "textarea", rows: 2, required: true },
      { key: "successCriteria", label: "Success criteria (required)", placeholder: "I can...", type: "list", required: true },
      { key: "priorKnowledge", label: "Prior knowledge / likely misconceptions", placeholder: "Likely errors to watch for...", type: "textarea", rows: 3, span: 2 },
      { key: "adaptiveTeaching", label: "Adaptive teaching / SEN support", placeholder: "Scaffolds, challenge, pupils with special educational needs...", type: "textarea", rows: 3, span: 2 },
    ]},
    { id: "lesson", title: "Lesson structure", fields: [
      { key: "starter", label: "Starter / retrieval", placeholder: "Retrieval of earlier learning...", type: "textarea", rows: 2, span: 2 },
      { key: "main", label: "Main teaching and practice (required)", placeholder: "Explanation, modelling, practice...", type: "textarea", rows: 5, required: true, span: 2 },
      { key: "plenary", label: "Plenary (required)", placeholder: "Check against success criteria...", type: "textarea", rows: 2, required: true, span: 2 },
    ]},
    { id: "assessment", title: "Assessment & follow-up", fields: [
      { key: "assessmentForLearning", label: "Assessment for learning", placeholder: "Planned questions and what you will do with the answers...", type: "textarea", rows: 3, span: 2 },
      { key: "resources", label: "Resources / other adults", placeholder: "Materials, role of any teaching assistant...", type: "textarea", rows: 2 },
      { key: "homework", label: "Homework", placeholder: "Task and due date...", type: "textarea", rows: 2 },
      { key: "evaluation", label: "Evaluation (after lesson)", placeholder: "Who needs more help next lesson...", type: "textarea", rows: 2, span: 2 },
    ]},
  ],
  objectiveKeys: ["learningObjective", "successCriteria"],
  activityKeys: ["starter", "main", "plenary"],
  materialsKey: "resources",
  assessmentKey: "assessmentForLearning",
  differentiationKey: "adaptiveTeaching",
  homeworkKey: "homework",
  reflectionKey: "evaluation",
};

export const NIGERIAN_CONFIG: FormatConfig = {
  key: "NIGERIAN_LESSON_NOTE",
  marker: NIGERIAN_PLAN_MARKER,
  title: "Nigerian lesson note",
  subtitle: "Behavioural objectives, entry behaviour, presentation steps, evaluation and assignment.",
  sections: [
    { id: "admin", title: "Lesson details", fields: [
      { key: "termWeek", label: "Term / week", placeholder: "e.g. Term 2, Week 4", type: "text" },
      { key: "topic", label: "Topic", placeholder: "Lesson topic", type: "text" },
      { key: "subTopic", label: "Sub-topic", placeholder: "Sub-topic", type: "text" },
      { key: "behaviouralObjectives", label: "Behavioural objectives (required)", placeholder: "By the end of the lesson, students should be able to...", type: "list", required: true, span: 2 },
      { key: "previousKnowledge", label: "Previous knowledge / entry behaviour", placeholder: "What students already know...", type: "textarea", rows: 2, span: 2 },
    ]},
    { id: "prep", title: "Materials and references", fields: [
      { key: "instructionalMaterials", label: "Instructional materials", placeholder: "Charts, objects, worksheets...", type: "list" },
      { key: "referenceMaterials", label: "Reference materials", placeholder: "Textbook, pages, curriculum document...", type: "text" },
    ]},
    { id: "lesson", title: "Presentation", hint: "Teacher and student activities.", fields: [
      { key: "introduction", label: "Introduction (required)", placeholder: "Link from previous knowledge to the topic...", type: "textarea", rows: 3, required: true, span: 2 },
      { key: "stepI", label: "Step I (teacher / students)", placeholder: "Teacher activity and students activity...", type: "textarea", rows: 3, span: 2 },
      { key: "stepII", label: "Step II (teacher / students)", placeholder: "Teacher activity and students activity...", type: "textarea", rows: 3, span: 2 },
      { key: "stepIII", label: "Step III (teacher / students)", placeholder: "Teacher activity and students activity...", type: "textarea", rows: 3, span: 2 },
      { key: "summaryBoardNote", label: "Summary / board note", placeholder: "What students copy...", type: "textarea", rows: 3, span: 2 },
    ]},
    { id: "assessment", title: "Evaluation & assignment", fields: [
      { key: "evaluation", label: "Evaluation (required)", placeholder: "Questions that match each objective...", type: "textarea", rows: 3, required: true, span: 2 },
      { key: "assignment", label: "Assignment", placeholder: "Take-home task...", type: "textarea", rows: 2, span: 2 },
    ]},
  ],
  objectiveKeys: ["behaviouralObjectives"],
  activityKeys: ["introduction", "stepI", "stepII", "stepIII", "summaryBoardNote"],
  materialsKey: "instructionalMaterials",
  assessmentKey: "evaluation",
  homeworkKey: "assignment",
  standardsKey: "topic",
};

export const FORMAT_CONFIGS: Record<LessonPlanFormatKey, FormatConfig> = {
  LIBERIAN_DAILY: LIBERIAN_CONFIG,
  AMERICAN_HUNTER: AMERICAN_CONFIG,
  BRITISH_DAILY: BRITISH_CONFIG,
  NIGERIAN_LESSON_NOTE: NIGERIAN_CONFIG,
};
