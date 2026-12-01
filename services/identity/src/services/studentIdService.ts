import {
  allocateIdentityNumber,
  backfillIdentityNumbers,
} from "./idNumberService";

export async function allocateStudentId(schoolId: string): Promise<string> {
  return allocateIdentityNumber(schoolId, "STUDENT");
}

export async function backfillStudentIds(schoolId?: string): Promise<number> {
  return (await backfillIdentityNumbers(schoolId, "STUDENT")).assigned;
}
