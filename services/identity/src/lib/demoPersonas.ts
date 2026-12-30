/**
 * Realistic persona fixtures shared by both demo-school seeding paths:
 * - the `SEED_DEMO=true` Identity CLI seed (smoke-test login accounts), and
 * - the Super Admin "seed demo school" endpoint.
 *
 * Identity.User stores a single `name` column, so first and last names are
 * combined there, with distinct first.last emails, UK phone numbers, postal
 * addresses, dates of birth, gender, employee ids and parent contact details.
 */
import type { PrismaClient } from "@prisma/client";
import {
  generateParentAccessCode,
  getParentPacSecretVersion,
  hashParentAccessCode,
  makeParentAccessGlobalLookupHash,
  makeParentAccessLookupHash,
  maskParentAccessCode,
} from "../domain/parentAccess";
import { encryptCredentialSecret } from "./credentialCrypto";

export type DemoAccount = {
  role: string;
  email: string;
  name: string;
  phone: string;
  address: string;
  dob?: string;
  gender?: string;
  employeeId?: string;
  department?: string;
  designation?: string;
  joiningDate?: string;
  photoUrl?: string | null;
  parentName?: string;
  parentPhone?: string;
  stream?: string;
  feeCohort?: string;
  /** Indices into DEMO_STUDENTS for parent -> student links. */
  parentOf?: number[];
};

/** Stable emails used by Playwright / HTTP smoke jobs (password: admin123). */
export const CANONICAL_DEMO_USERS: DemoAccount[] = [
  {
    role: "SCHOOL_ADMIN",
    email: "schooladmin@yoursms.com",
    name: "Eleanor Whitaker",
    phone: "+44 7700 900101",
    address: "14 Richmond Green, Richmond, London TW10 6AA",
    dob: "1982-04-17",
    gender: "FEMALE",
    employeeId: "ADM-0001",
    department: "School Administration",
    designation: "School Business Manager",
    joiningDate: "2019-09-01",
  },
  {
    role: "PRINCIPAL",
    email: "principal@yoursms.com",
    name: "Alistair Morgan",
    phone: "+44 7700 900102",
    address: "8 Kew Gardens Road, Kew, Richmond TW9 3HD",
    dob: "1974-11-02",
    gender: "MALE",
    employeeId: "ADM-0002",
    department: "Senior Leadership",
    designation: "Headteacher",
    joiningDate: "2016-01-11",
  },
  {
    role: "TEACHER",
    email: "teacher@yoursms.com",
    name: "Clara Jennings",
    phone: "+44 7700 900103",
    address: "22 Queen Charlotte Street, London TW9 1NA",
    dob: "1988-06-24",
    gender: "FEMALE",
    employeeId: "TCH-1000",
    department: "Mathematics",
    designation: "Senior Mathematics Teacher",
    joiningDate: "2020-09-01",
    photoUrl: "https://i.pravatar.cc/150?u=teacher@yoursms.com",
  },
  {
    role: "STUDENT",
    email: "student@yoursms.com",
    name: "Oliver Bennett",
    phone: "+44 7700 900201",
    address: "41 Oak Lane, Richmond, London TW10 5DS",
    dob: "2012-03-09",
    gender: "MALE",
    stream: "SCIENCE",
    feeCohort: "RETURNING",
    parentName: "Sarah Bennett",
    parentPhone: "+44 7700 900301",
  },
  {
    role: "PARENT",
    email: "parent@yoursms.com",
    name: "Sarah Bennett",
    phone: "+44 7700 900301",
    address: "41 Oak Lane, Richmond, London TW10 5DS",
    dob: "1985-08-14",
    gender: "FEMALE",
    parentOf: [-1], // canonical student@yoursms.com
  },
  {
    role: "ACCOUNTANT",
    email: "accountant@yoursms.com",
    name: "Rachel Goldstein",
    phone: "+44 7700 900104",
    address: "5 Sheen Road, Richmond TW9 1AD",
    dob: "1980-02-11",
    gender: "FEMALE",
    employeeId: "ADM-0003",
    department: "Finance",
    designation: "School Accountant",
    joiningDate: "2021-04-19",
  },
  {
    role: "REGISTRAR",
    email: "registrar@yoursms.com",
    name: "Nadia Rahman",
    phone: "+44 7700 900105",
    address: "19 Mortlake High Street, London SW14 8HL",
    dob: "1986-09-30",
    gender: "FEMALE",
    employeeId: "ADM-0004",
    department: "School Administration",
    designation: "Admissions Registrar",
    joiningDate: "2018-08-20",
  },
  {
    role: "VPI",
    email: "vpi@yoursms.com",
    name: "Gareth Hughes",
    phone: "+44 7700 900106",
    address: "3 Hill Rise, Richmond TW10 6UA",
    dob: "1979-12-05",
    gender: "MALE",
    employeeId: "ADM-0005",
    department: "Senior Leadership",
    designation: "Vice Principal (Instruction)",
    joiningDate: "2017-09-01",
  },
  {
    role: "VPA",
    email: "vpa@yoursms.com",
    name: "Helen Osei",
    phone: "+44 7700 900107",
    address: "27 Kew Road, Richmond TW9 2PN",
    dob: "1981-07-22",
    gender: "FEMALE",
    employeeId: "ADM-0006",
    department: "Senior Leadership",
    designation: "Vice Principal (Administration)",
    joiningDate: "2018-09-01",
  },
  {
    role: "TRANSPORTATION",
    email: "transport@yoursms.com",
    name: "Victor Brooks",
    phone: "+44 7700 900108",
    address: "66 Lower Richmond Road, London SW15 1LU",
    dob: "1977-05-18",
    gender: "MALE",
    employeeId: "OPS-0001",
    department: "Operations",
    designation: "Transport Coordinator",
    joiningDate: "2020-02-03",
  },
  {
    role: "MAINTENANCE",
    email: "maintenance@yoursms.com",
    name: "Tomasz Kowalski",
    phone: "+44 7700 900109",
    address: "12 Chiswick High Road, London W4 1TH",
    dob: "1983-01-27",
    gender: "MALE",
    employeeId: "OPS-0002",
    department: "Facilities",
    designation: "Site Maintenance Lead",
    joiningDate: "2019-11-12",
  },
  {
    role: "LIBRARIAN",
    email: "librarian@yoursms.com",
    name: "Beatrice Clarke",
    phone: "+44 7700 900110",
    address: "30 Barnes High Street, London SW13 9LW",
    dob: "1990-03-15",
    gender: "FEMALE",
    employeeId: "OPS-0003",
    department: "Library",
    designation: "Head Librarian",
    joiningDate: "2022-01-10",
  },
  {
    role: "NURSE",
    email: "nurse@yoursms.com",
    name: "Faith Adeyemi",
    phone: "+44 7700 900111",
    address: "9 Church Road, Barnes, London SW13 9DT",
    dob: "1987-10-03",
    gender: "FEMALE",
    employeeId: "OPS-0004",
    department: "Student Welfare",
    designation: "School Nurse",
    joiningDate: "2021-09-06",
  },
  {
    role: "COUNSELOR",
    email: "counselor@yoursms.com",
    name: "Maya Lindqvist",
    phone: "+44 7700 900112",
    address: "44 Elmbank Gardens, Barnes, London SW13 0NX",
    dob: "1991-06-08",
    gender: "FEMALE",
    employeeId: "OPS-0005",
    department: "Student Welfare",
    designation: "Student Counsellor",
    joiningDate: "2023-01-09",
  },
  {
    role: "SECURITY",
    email: "security@yoursms.com",
    name: "Dariusz Nowak",
    phone: "+44 7700 900113",
    address: "7 Cambridge Road, Hounslow TW3 1PE",
    dob: "1975-09-21",
    gender: "MALE",
    employeeId: "OPS-0006",
    department: "Facilities",
    designation: "Security Chief",
    joiningDate: "2019-04-01",
  },
  {
    role: "IT_ADMIN",
    email: "itadmin@yoursms.com",
    name: "Priyanka Shah",
    phone: "+44 7700 900114",
    address: "18 Chiswick Lane, London W4 2JQ",
    dob: "1990-11-12",
    gender: "FEMALE",
    employeeId: "OPS-0007",
    department: "IT & Digital Learning",
    designation: "IT Administrator",
    joiningDate: "2021-08-16",
  },
  {
    role: "PROCUREMENT",
    email: "procurement@yoursms.com",
    name: "Imogen Fletcher",
    phone: "+44 7700 900115",
    address: "62 Twickenham Road, Isleworth TW7 7AJ",
    dob: "1984-02-28",
    gender: "FEMALE",
    employeeId: "OPS-0008",
    department: "Finance",
    designation: "Procurement Officer",
    joiningDate: "2022-05-09",
  },
  {
    role: "ATHLETICS_DIRECTOR",
    email: "athletics@yoursms.com",
    name: "Callum Fraser",
    phone: "+44 7700 900116",
    address: "11 St Margarets Road, Twickenham TW1 2LJ",
    dob: "1983-04-06",
    gender: "MALE",
    employeeId: "OPS-0009",
    department: "Athletics",
    designation: "Director of Sport",
    joiningDate: "2020-09-01",
  },
  {
    role: "HOSTEL_WARDEN",
    email: "hostel@yoursms.com",
    name: "Grace Mwangi",
    phone: "+44 7700 900117",
    address: "25 Crown Road, Twickenham TW1 3EJ",
    dob: "1988-12-19",
    gender: "FEMALE",
    employeeId: "OPS-0010",
    department: "Boarding",
    designation: "Hostel Warden",
    joiningDate: "2022-09-01",
  },
  {
    role: "CAFETERIA_MANAGER",
    email: "cafeteria@yoursms.com",
    name: "Lorenzo Bellini",
    phone: "+44 7700 900118",
    address: "33 London Road, Isleworth TW7 5BJ",
    dob: "1979-08-25",
    gender: "MALE",
    employeeId: "OPS-0011",
    department: "Catering",
    designation: "Cafeteria Manager",
    joiningDate: "2020-01-20",
  },
];

/** Five subject-specialist teachers with first/last names, emails and contact details. */
export const DEMO_TEACHERS: DemoAccount[] = [
  {
    role: "TEACHER",
    email: "amelia.hart@demoschool.com",
    name: "Amelia Hart",
    phone: "+44 7700 900121",
    address: "17 Kew Foot Road, Richmond TW9 2SS",
    dob: "1989-02-14",
    gender: "FEMALE",
    employeeId: "TCH-1001",
    department: "Science",
    designation: "Physics Teacher",
    joiningDate: "2021-09-01",
    photoUrl: "https://i.pravatar.cc/150?u=amelia.hart@demoschool.com",
  },
  {
    role: "TEACHER",
    email: "daniel.okafor@demoschool.com",
    name: "Daniel Okafor",
    phone: "+44 7700 900122",
    address: "4 Queen's Road, Richmond TW9 1SD",
    dob: "1986-05-03",
    gender: "MALE",
    employeeId: "TCH-1002",
    department: "English",
    designation: "English Literature Teacher",
    joiningDate: "2019-09-01",
    photoUrl: "https://i.pravatar.cc/150?u=daniel.okafor@demoschool.com",
  },
  {
    role: "TEACHER",
    email: "priya.nair@demoschool.com",
    name: "Priya Nair",
    phone: "+44 7700 900123",
    address: "28 Sheen Lane, London SW14 8LP",
    dob: "1992-09-11",
    gender: "FEMALE",
    employeeId: "TCH-1003",
    department: "Science",
    designation: "Chemistry Teacher",
    joiningDate: "2022-09-01",
    photoUrl: "https://i.pravatar.cc/150?u=priya.nair@demoschool.com",
  },
  {
    role: "TEACHER",
    email: "marcus.reid@demoschool.com",
    name: "Marcus Reid",
    phone: "+44 7700 900124",
    address: "51 Beverley Road, Barnes, London SW13 9HL",
    dob: "1984-12-01",
    gender: "MALE",
    employeeId: "TCH-1004",
    department: "Humanities",
    designation: "History Teacher",
    joiningDate: "2018-09-01",
    photoUrl: "https://i.pravatar.cc/150?u=marcus.reid@demoschool.com",
  },
  {
    role: "TEACHER",
    email: "sofia.alvarez@demoschool.com",
    name: "Sofia Alvarez",
    phone: "+44 7700 900125",
    address: "9 Abbey Road, Barking IG11 7AR",
    dob: "1994-03-28",
    gender: "FEMALE",
    employeeId: "TCH-1005",
    department: "Science",
    designation: "Biology Teacher",
    joiningDate: "2023-09-01",
    photoUrl: "https://i.pravatar.cc/150?u=sofia.alvarez@demoschool.com",
  },
];

const STREETS = [
  "Oak Lane, Richmond, London TW10 5DS",
  "Maple Avenue, Richmond, London TW10 6HN",
  "Cedar Road, Kew, Richmond TW9 3QA",
  "Willow Close, Barnes, London SW13 0JG",
  "Birch Gardens, Sheen, London SW14 7NN",
  "Hazel Drive, Twickenham TW1 4QY",
  "Chestnut Way, Isleworth TW7 6PT",
  "Poplar Street, Chiswick, London W4 3BL",
  "Alder Mews, Mortlake, London SW14 8EP",
  "Rowan Place, Hounslow TW3 2AB",
];

const FIRST_NAMES = [
  "Oliver", "Isla", "Noah", "Freya", "Leo", "Mia", "Archie", "Ava",
  "Theo", "Lily", "Ethan", "Ruby", "Jacob", "Evie", "Samuel", "Layla",
  "Harrison", "Amara", "Benjamin", "Chloe",
];
const LAST_NAMES = [
  "Bennett", "Patel", "Osei", "Kowalski", "Foster", "Ibrahim", "Clarke", "Moreau",
  "Singh", "Walsh", "Chen", "Holloway", "Duarte", "Mensah", "Brooks", "Fischer",
  "Nakamura", "Adeyemi", "Turner", "Silva",
];
const PARENTS = [
  { name: "Sarah Bennett", email: "sarah.bennett@parents.demoschool.com", phone: "+44 7700 900301" },
  { name: "Aisha Patel", email: "aisha.patel@parents.demoschool.com", phone: "+44 7700 900302" },
  { name: "Kwame Osei", email: "kwame.osei@parents.demoschool.com", phone: "+44 7700 900303" },
  { name: "Piotr Kowalski", email: "piotr.kowalski@parents.demoschool.com", phone: "+44 7700 900304" },
];

/** Twenty students with realistic names, emails, addresses, phones and parent contacts. */
export const DEMO_STUDENTS: DemoAccount[] = FIRST_NAMES.map((first, i) => {
  const last = LAST_NAMES[i];
  const parent = PARENTS[i % PARENTS.length];
  const year = 2011 + (i % 4);
  const month = String((i % 12) + 1).padStart(2, "0");
  const day = String((i % 27) + 1).padStart(2, "0");
  return {
    role: "STUDENT",
    email: `${first.toLowerCase()}.${last.toLowerCase()}@student.demoschool.com`,
    name: `${first} ${last}`,
    phone: `+44 7700 900${String(201 + i).padStart(3, "0")}`,
    address: `${(i % 40) + 2} ${STREETS[i % STREETS.length]}`,
    dob: `${year}-${month}-${day}`,
    gender: i % 2 === 0 ? "FEMALE" : "MALE",
    stream: i % 3 === 0 ? "ARTS" : "SCIENCE",
    feeCohort: i % 4 === 0 ? "NEW" : "RETURNING",
    parentName: parent.name,
    parentPhone: parent.phone,
  };
});

/** Four demo parents linked to subsets of the student roster. */
export const DEMO_PARENTS: DemoAccount[] = PARENTS.map((p, i) => ({
  role: "PARENT",
  email: p.email,
  name: p.name,
  phone: p.phone,
  address: `${(i % 40) + 2} ${STREETS[i]}`,
  dob: `198${i + 2}-0${i + 2}-1${i + 3}`,
  gender: i % 2 === 0 ? "FEMALE" : "MALE",
  parentOf: DEMO_STUDENTS.map((_, idx) => idx).filter((idx) => idx % PARENTS.length === i),
}));

/** All demo accounts, for reporting / credential hand-off. */
export function demoAccountDirectory() {
  return [...CANONICAL_DEMO_USERS, ...DEMO_TEACHERS, ...DEMO_STUDENTS, ...DEMO_PARENTS];
}

type Db = PrismaClient | any;

function toUserData(account: DemoAccount, schoolId: string, passwordHash: string) {
  return {
    email: account.email,
    name: account.name,
    role: account.role,
    schoolId,
    passwordHash,
    isActive: true,
    mustChangePassword: false,
    phone: account.phone,
    address: account.address,
    dob: account.dob ? new Date(`${account.dob}T00:00:00.000Z`) : null,
    gender: account.gender ?? null,
    employeeId: account.employeeId ?? null,
    department: account.department ?? null,
    designation: account.designation ?? null,
    joiningDate: account.joiningDate ? new Date(`${account.joiningDate}T00:00:00.000Z`) : null,
    photoUrl:
      account.photoUrl ??
      (account.role === "TEACHER"
        ? `https://i.pravatar.cc/150?u=${account.email}`
        : null),
    parentName: account.parentName ?? null,
    parentPhone: account.parentPhone ?? null,
    stream: account.stream ?? null,
    feeCohort: account.feeCohort ?? null,
  };
}

/** Idempotently upsert all demo personas, parent links and parent access codes. */
export async function seedDemoPersonas(
  db: Db,
  schoolId: string,
  passwordHash: string
): Promise<{ count: number; accounts: Array<{ role: string; email: string; name: string }> }> {
  const all = [...CANONICAL_DEMO_USERS, ...DEMO_TEACHERS, ...DEMO_STUDENTS, ...DEMO_PARENTS];
  const byEmail = new Map<string, string>();

  for (const account of all) {
    const data = toUserData(account, schoolId, passwordHash);
    const user = await db.user.upsert({
      where: { email: account.email },
      update: data,
      create: data,
    });
    byEmail.set(account.email, user.id);
  }

  const canonicalStudentId = byEmail.get("student@yoursms.com");
  const parentAccounts = [...CANONICAL_DEMO_USERS.filter((u) => u.role === "PARENT"), ...DEMO_PARENTS];

  for (const parent of parentAccounts) {
    const parentId = byEmail.get(parent.email);
    if (!parentId) continue;
    const childIds = (parent.parentOf || [])
      .map((idx) => (idx === -1 ? canonicalStudentId : byEmail.get(DEMO_STUDENTS[idx]?.email)))
      .filter(Boolean) as string[];
    for (const studentId of childIds) {
      await db.parentStudent.upsert({
        where: { parentId_studentId: { parentId, studentId } },
        create: { parentId, studentId },
        update: {},
      });
    }
    const existing = await db.parentAccessCode.findUnique({
      where: { userId_schoolId: { userId: parentId, schoolId } },
    });
    if (!existing) {
      const code = generateParentAccessCode();
      const secretVersion = getParentPacSecretVersion();
      await db.parentAccessCode.create({
        data: {
          userId: parentId,
          schoolId,
          codeHash: hashParentAccessCode(code),
          codeLookupHash: makeParentAccessLookupHash(schoolId, code, secretVersion),
          globalLookupHash: makeParentAccessGlobalLookupHash(code, secretVersion),
          codeEncrypted: encryptCredentialSecret(code),
          codeHint: maskParentAccessCode(code),
          secretVersion,
        },
      });
    }
  }

  return {
    count: all.length,
    accounts: all.map(({ role, email, name }) => ({ role, email, name })),
  };
}
