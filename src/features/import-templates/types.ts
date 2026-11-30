export type DropdownList = {
  key: string;
  name: string;
  label: string;
  values: string[];
};

export type DropdownRule = {
  sheetName: string;
  column: string;
  startRow: number;
  endRow: number;
  listName: string;
  errorStyle?: "stop" | "warning";
};

export type FreezePaneSpec = {
  sheetName: string;
  topLeftCell: string;
  xSplit: number;
  ySplit: number;
};

export type WorkbookValidationSpec = {
  lists: DropdownList[];
  rules: DropdownRule[];
  freeze?: FreezePaneSpec;
};

export type TemplateOptionSet = {
  warnings?: string[];
  classGroup?: string[];
  gradeLevel?: string[];
  classroomCode?: string[];
  feeCohort?: string[];
  staffRole?: string[];
  [key: string]: string[] | undefined;
};
