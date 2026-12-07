# Student Import Feature Update - Implementation Plan

## Overview
This plan outlines the changes needed to the student import feature to handle parent email associations correctly per the three specified requirements.

## Requirements

### 1. Only one parent email required
- During student import, only one of the two parent email fields (`parent1email` or `parent2email`) needs to be provided
- Either `parentEmail` OR `parent2Email` is sufficient - not both required
- The import should accept rows where only one parent email is filled

### 2. Duplicate parent2email linking
- If `parent2email` is already associated with existing student records
- The new student should be linked to the same parent email address
- This ensures consistency - multiple students can share the same parent

### 3. Priority for existing parent emails
- If a student record has both parent emails
- Use the parent email that is already associated with another student record if it exists
- This ensures we maintain existing parent-student relationships

## Implementation Analysis

### Current Codebase Structure
- **Client-side**: `src/features/bulk-import/parseSpreadsheet.ts` - parses CSV/Excel files
- **Service layer**: `services/identity/src/services/bulkImportService.ts` - handles import logic
- **API layer**: `src/features/bulk-import/api.ts` - API wrappers
- **UI**: `src/features/bulk-import/ImportRosterModal.tsx` - import modal

### Current Implementation Review
The `importStudents` function in `bulkImportService.ts` already handles parent emails:
- Lines 725-757: Process `row.parentEmail` - creates/finds parent and links
- Lines 759-791: Process `row.parent2Email` - creates/finds parent and links

The `findOrCreateUser` function in `userService.ts` already:
- Checks if a user with that email already exists
- Returns existing user if found (created: false)
- Creates new user if not found

### Required Changes

#### 1. Priority Logic for Both Parent Emails
When a student row has both `parentEmail` and `parent2Email`:
- Check which one is already associated with existing students/parents
- Prioritize the one that already exists in the system
- If neither exists, use a consistent default (parent1/parentEmail)

#### 2. Ensure Duplicate parent2email Links to Same Parent
- The `findOrCreateUser` already handles this by looking up by email
- Need to ensure the parent-student linking (`createParentLink`) uses the existing parent record

#### 3. Only One Parent Email Required
- Already supported - both fields are optional
- Need to ensure UI/validation accepts rows with just one email

## Files to Modify

### 1. `services/identity/src/services/bulkImportService.ts`
- Modify `importStudents` function to add priority logic
- When both parent emails are present, check which one exists in the system
- Link student to the existing parent if either email matches

### 2. `services/identity/src/services/userService.ts`
- The `findOrCreateUser` function already handles existing emails correctly
- May need minor adjustments to ensure parent linking works properly

### 3. `src/features/bulk-import/ImportRosterModal.tsx`
- UI already supports optional parent emails
- May need minor updates to display correct messages

### 4. `src/features/bulk-import/parseSpreadsheet.ts`
- Already extracts `parentEmail` and `parent2Email` fields
- No changes needed to the parser

## Priority Logic Implementation

| Scenario | Action |
|----------|--------|
| Only parent1email provided | Use parent1email |
| Only parent2email provided | Use parent2email |
| Both provided, parent1email exists | Use parent1email |
| Both provided, parent2email exists | Use parent2email |
| Both provided, neither exists | Use parent1email (consistent choice) |
| Duplicate parent2email | Link to existing parent |

## Data Flow

1. **Upload CSV/Excel** with student data including optional parent emails
2. **Parse rows** - extract `parentEmail` and `parent2Email` fields
3. **Server processing** (per row):
   - Identify which parent email(s) are provided
   - Query database for existing parent records with matching email
   - If existing parent found: link student to that parent
   - If no existing parent: create new parent record
   - If both parent emails provided, prefer the one that already exists
4. **Return import results** with success/failure status and parent linking info

## Testing Scenarios

1. Import with only parent1email
2. Import with only parent2email
3. Import with both parent emails (existing parent in system)
4. Import with both parent emails (new parent)
5. Import with duplicate parent2email (should link to same parent)
6. Import with no parent emails
7. Import with returning students sharing same parent email

## Risk Assessment

- **Low risk**: Changes are confined to import functionality
- **Medium risk**: Parent email linking affects student records
- **Mitigation**: Ensure proper validation and provide clear import results showing parent linking status

## Rollback Plan

If issues are found, the changes to `bulkImportService.ts` can be reverted while maintaining the existing import functionality. The `findOrCreateUser` function's behavior is preserved.