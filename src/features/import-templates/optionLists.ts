import type { DropdownList } from "./types";

export const GENDER_LIST: DropdownList = {
  key: "gender",
  name: "DV_Gender",
  label: "Gender",
  values: ["MALE", "FEMALE", "OTHER"],
};

export const FEE_COHORT_LIST: DropdownList = {
  key: "feeCohort",
  name: "DV_FeeCohort",
  label: "Fee Cohort",
  values: ["NEW", "RETURNING"],
};

export const STREAM_LIST: DropdownList = {
  key: "stream",
  name: "DV_Stream",
  label: "Arts / Science",
  values: ["ARTS", "SCIENCE"],
};

export const YES_NO_LIST: DropdownList = {
  key: "yesNo",
  name: "DV_YesNo",
  label: "Yes / No",
  values: ["Yes", "No"],
};

export const TRUE_FALSE_LIST: DropdownList = {
  key: "trueFalse",
  name: "DV_TrueFalse",
  label: "True / False",
  values: ["TRUE", "FALSE"],
};

export const QUESTION_TYPE_LIST: DropdownList = {
  key: "questionType",
  name: "DV_QuestionType",
  label: "Question Type",
  values: ["Multiple Choice", "True/False", "Fill in the blank", "Essay"],
};

export function makeList(
  key: string,
  name: string,
  values: string[],
  label = key
): DropdownList {
  const normalized = values.map((value) => value.trim()).filter(Boolean);
  return { key, name, label, values: [...new Set(normalized)] };
}
