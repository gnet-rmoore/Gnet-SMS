# School ERP Platform Documentation

Welcome to the official documentation directory for the School ERP Platform. This directory contains detailed architectural specifications, data models, feature guides, and developer workflows to help you understand and extend the system.

## 📁 Documentation Map

### 0. [Docker setup — build & run on any computer](./DOCKER_SETUP.md)
Clone the repo, build containers with Docker Compose, open the SPA, demo logins, day-to-day commands, and troubleshooting.

### 1. [Gradebook & Grading Architecture](./gradebook-architecture.md)
Detailed breakdown of the custom grading configuration system:
- JSON-based `gradebookConfig` weights.
- Multi-category Grade Legends (`CLASS`, `ASSIGNMENT`, `QUIZ`).
- Weighted average calculations (Backend + Frontend parity).
- Dynamic columns inside Grade Sheets and Student Grade views.

### 2. [Grades Import](./GRADES_IMPORT_PLAN.md)
Role-gated class → subject → term → assessment grade import: spreadsheet templates generated from Gradebook Structure and Grade Legend, server-side validation, draft-only writes, and idempotent re-import.

### 3. [Database Schema & Models](./database-schema.md)
An overview of the database layout managed via Prisma and SQLite/PostgreSQL:
- Key entities: `School`, `User`, `GradeLegend`, `GradeScale`, `Grade`, `PeriodGradeSummary`, `AnnualGradeSummary`.
- Relationships and data flow for grade capturing and summary generations.

### 4. [Development & Operations Guide](./development-guide.md)
Instructions for local environment setups, database synchronization, migrations, testing, and production builds.

### 5. [ERP Features & Future Extensions Guide](./features-guide.md)
Comprehensive breakdown of the academic, student, financial, administrative, and logistical modules, alongside plans for future iterations.

### 6. [Academics Architecture: Grade Levels vs. Class Groups](./grade-level-vs-class-group.md)
Clear definitions, structural rules, and database mapping explaining the key distinction between Grade Levels, Class Groups, and Subject-Specific Classrooms.

### 7. [Super Admin Credentials](./SUPERADMIN_CREDENTIALS.md)
Platform credential services: capability matrix, AES-256-GCM encryption at rest, email-provider secrets, per-service reference, tests, and production runbook.

### 8. [Super Admin Database Maintenance](./SA_DATABASE_MAINTENANCE.md)
Backup Database (`pg_dump` + optional off-box copy) and Optimize Tables (`VACUUM ANALYZE`): endpoints, readiness status, configuration, troubleshooting, and runbook.

### 9. [Excel Import Dropdown Validation](./EXCEL_DROPDOWN_VALIDATION_PLAN.md)
Native Excel Data Validation for roster, grade, lesson-plan, and question templates: generated option lists, dynamic named ranges, visible dropdown arrows, and legacy CSV/ZIP compatibility.

### 10. [School Year Settings & School-Wide Grade Import Upgrade](./SCHOOL_YEAR_AND_GRADE_IMPORT_UPGRADE_PLAN.md)
School-year management in Settings, year-scoped grade import, bulk template ZIP download, multi-file/folder upload, editable review before import, and upload validation hardening.

### 11. [Arts & Science Streams + Per-Stream Gradebook Structures](./ARTS_SCIENCE_STREAMS_AND_GRADEBOOK_PLAN.md)
Student academic streams, stream-scoped rosters/downloads, and separate Gradebook Structures for Arts and Science.

---

## 🚀 Key Features Overview

The School ERP Platform is a full-stack educational management system that features:
- **School settings customization** (branding color, grade sheet/report card templates, custom grading scales).
- **Comprehensive Grade Book** that calculates dynamic averages according to customizable category weights.
- **Academic workflows** covering calendar scheduling, exams creation, grading processes, report card generation, and student records.
- **Administration modules** for Admissions, Hostel, Cafeteria, Transport/Bus Routes, Security, Clinic, Procurement, and Financial Payroll/Expenses.
