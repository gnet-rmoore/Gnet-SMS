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

export type WorkbookValidationSpec = {
  lists: DropdownList[];
  rules: DropdownRule[];
};

export type TemplateOptionSet = {
  warnings?: string[];
  [key: string]: string[] | undefined;
};
