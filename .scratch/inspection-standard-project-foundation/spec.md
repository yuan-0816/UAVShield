# 第一里程碑：檢測規範管理、專案建檔與資料整理

Status: resolved

## Problem Statement

無人機資安檢測目前缺少一個可由單一檢測人員在 Windows 電腦上使用的統一工具，將檢測規範、專案資訊、自我宣告表與專案基本照片可靠地整理為可持續編輯的檢測專案。若只依賴人工整理 Word、零散照片與各自維護的表格，規範版本、欄位對應、專案範圍及歷次文件容易失去一致性，也無法為後續檢測過程與報告產生建立穩定基礎。

第一個可實際使用的里程碑必須先解決「規範從何而來」、「專案依哪個規範建立」、「專案資訊如何維護」、「客戶自我宣告表如何安全匯入」及「相關檔案如何避免在失敗或替換時遺失」等問題。系統必須讓維護者透過前端管理規範與全域欄位，不要求直接編輯 JSON；讓檢測人員建立、開啟及編輯專案；並在任何檔案操作失敗時避免留下半成品。

## Solution

建立一套只在 Windows 單機執行的瀏覽器應用程式。前端提供系統首頁、檢測規範管理、專案資訊設定及檢測專案工作區；本機 FastAPI 後端集中管理 JSON、DOCX、照片與專案資料夾，且只接受回環位址連線。

維護者可以建立及管理檢測規範草稿、啟用版本、停用版本、新版本與受控文字勘誤，也可以管理全域專案資訊分組、一般欄位、三個固定照片組及其照片槽位。維護者仍在 Word 中製作自我宣告表版面及內容控制項，系統則提供預期清單、掃描、檢查、XML 同步與確認標準。

檢測人員可以選擇儲存位置、規範版本、檢測章節並填寫建立時必填資料，以原子操作建立專案；之後可開啟專案、修改名稱與專案資訊、調整檢測範圍、管理 UAV／GCS／ENV 基本照片，以及預覽並確認自我宣告表帶來的逐欄變更。專案名稱、資訊、範圍、照片與目前自我宣告表共用一次明確儲存，全部成功才正式提交。

此里程碑建立後續檢測與報告所需的穩定資料基礎，但不提供測項執行、決策樹、測項證據、報告範本管理或 Word 報告產生。

## User Stories

1. As a 使用者, I want to see a single system homepage, so that I can clearly choose between creating a project, opening a project, managing inspection standards, and configuring project information.
2. As a 使用者, I want only one primary workspace open in the browser tab, so that project, standard, and global settings edits cannot be confused with each other.
3. As a 使用者, I want to be warned before leaving a workspace with unsaved or failed changes, so that I do not lose work silently.
4. As a 使用者, I want all visible interface text to come from Traditional Chinese language resources, so that future language changes do not require rewriting components.
5. As a 使用者, I want statuses to use both color and text, so that meaning does not depend on color alone.

6. As a 維護者, I want to see standards grouped by `standard_id`, so that versions of the same inspection standard are easy to distinguish from different standards.
7. As a 維護者, I want each version row to show name, version, draft／active／inactive status, structure lock status, and latest errata time, so that I can understand its lifecycle before opening it.
8. As a 維護者, I want to create a new standard from an empty draft, so that I can define a new standard family through the frontend.
9. As a 維護者, I want to edit the standard name, `standard_id`, and version while a new standard is an unlocked draft, so that incomplete identity information can be corrected before activation.
10. As a 維護者, I want a new version of an existing standard to be copied from an existing version with the same `standard_id`, so that I can modify the new version without rewriting unchanged content.
11. As a 維護者, I want version values validated as dot-separated numeric segments, so that versions sort numerically rather than as ordinary strings.
12. As a 維護者, I want new drafts to permit incomplete content, so that I can save work before every chapter and test item is ready.
13. As a 維護者, I want activation to validate the complete standard at once, so that an active version is always usable for project creation.
14. As a 維護者, I want all activation errors shown together and linked to their fields, so that I can correct the draft efficiently.
15. As a 維護者, I want activation to wait for the latest draft save to succeed, so that validation never runs against an older copy.
16. As a 維護者, I want active unlocked versions returned to draft before editing, so that activation remains an explicit lifecycle boundary.
17. As a 維護者, I want multiple versions of one standard to remain active simultaneously, so that projects can deliberately choose an older or newer supported version.
18. As a 維護者, I want inactive versions hidden from new project creation but still available to their existing projects, so that retirement does not break historical work.
19. As a 維護者, I want a standard version permanently structure-locked when its first project is successfully created, so that the project cannot later point to a changed structure.
20. As a 維護者, I want a locked version to remain locked even if projects are moved or removed outside the system, so that structure identity does not become ambiguous.
21. As a 維護者, I want to delete only unused unlocked versions after confirmation, so that referenced versions cannot disappear.
22. As a 維護者, I want the standard editor to show a left navigation tree and only the selected standard information, chapter, or test item on the right, so that large standards remain responsive.
23. As a 維護者, I want a newly opened standard to select standard information first, so that I can review identity and lifecycle before editing content.
24. As a 維護者, I want switching the selected chapter or test item to wait for the current field save, so that navigation cannot discard failed edits.
25. As a 維護者, I want draft text fields saved after focus leaves the field, so that ordinary edits are preserved without a separate save button.
26. As a 維護者, I want adding, deleting, moving, or reordering chapters and test items saved immediately, so that structural draft changes remain consistent.
27. As a 維護者, I want the editor status bar to show unsaved, saving, saved, or failed, so that I know whether it is safe to leave.
28. As a 維護者, I want to add an incomplete chapter at the end of the draft and finish it later, so that creation does not require a disruptive modal workflow.
29. As a 維護者, I want chapter IDs and names stored separately, so that readable numbering does not depend on display text.
30. As a 維護者, I want chapters ordered manually with move-up and move-down controls, so that report and project order follows the approved standard rather than automatic sorting.
31. As a 維護者, I want each active chapter to contain at least one complete test item, so that an active standard cannot contain an empty selectable chapter.
32. As a 維護者, I want to add an incomplete test item to a selected chapter, so that I can build its content incrementally.
33. As a 維護者, I want the editor to suggest the next test item ID from the chapter and existing maximum suffix, so that common numbering is faster while remaining editable.
34. As a 維護者, I want test items to stay within their chapter and use explicit ordering controls, so that accidental cross-chapter moves do not alter structure.
35. As a 維護者, I want to define each test item’s name, UAV／GCS targets, purpose, method, ordered criteria, and `AND`／`OR` logic, so that a later project can execute and determine the requirement correctly.
36. As a 維護者, I want deleting a chapter or test item to show exactly what will be removed and require confirmation, so that structural content is not lost accidentally.
37. As a 維護者, I want a failed structural save to restore or retain the visible item, so that the frontend never presents deletion that the backend did not commit.
38. As a 維護者, I want to correct text errors in a locked version without changing its structure or requirement meaning, so that typographical mistakes do not require project migration.
39. As a 維護者, I want errata mode to expose only approved text fields and keep IDs, targets, order, status, and structure read-only, so that errata cannot become a hidden structural change.
40. As a 維護者, I want edited test items and containing chapters marked with text and color, so that I can see the scope of pending errata.
41. As a 維護者, I want the errata confirmation to show old and new values grouped by chapter and test item, so that I can review the whole correction before saving.
42. As a 維護者, I want an errata save to archive the complete previous JSON and update the current version atomically, so that a failed archive or update leaves the standard unchanged.
43. As a 維護者, I want existing projects to show corrected standard text immediately without rewriting their project files, so that textual corrections remain centrally consistent.

44. As a 維護者, I want to manage one global project information field catalog, so that every existing and new project uses the same current field definitions.
45. As a 維護者, I want to create, rename, order, and delete empty project information groups, so that project information can be organized without hard-coded sections.
46. As a 維護者, I want each group to have a system-generated stable ID and editable display name, so that presentation can change without changing identity.
47. As a 維護者, I want only one level of groups, fields, and photo slots, so that the catalog remains understandable and projects can store values flatly.
48. As a 維護者, I want to add and edit general project information fields, so that customer and inspection data can evolve without code changes.
49. As a 維護者, I want each field to have a system-generated stable ID that becomes immutable after its first save, so that renamed fields continue to address the same project values without manual ID entry.
50. As a 維護者, I want field display names unique only within their group, so that different groups may use natural labels without creating unstable global keys.
51. As a 維護者, I want field types for single-line text, multiline text, date, hourly Taipei date-time, name／text list, and photo group, so that the confirmed project information formats are represented explicitly.
52. As a 維護者, I want non-photo field types to remain editable without scanning all projects, so that the global catalog can evolve while each project reports incompatible existing values locally.
53. As a 維護者, I want photo groups isolated from all other field type conversions, so that ordinary fields cannot accidentally acquire filesystem-backed photo semantics.
54. As a 維護者, I want each ordinary field or photo slot to be optional, required on project creation, or required before formal report, so that creation and final completeness are separate concepts.
55. As a 維護者, I want only single-line and multiline text fields to have a self-declaration Tag, so that unsupported Word values are not silently converted.
56. As a 維護者, I want current and historical Tags to remain globally unique and reserved, so that old declarations cannot map to a different field later.
57. As a 維護者, I want to deactivate rather than permanently delete a field, so that old project values and old declaration Tags remain interpretable.
58. As a 維護者, I want reactivated fields to recover their existing project values, so that temporary retirement does not destroy data.
59. As a 維護者, I want the three fixed UAV, GCS, and ENV photo groups to always exist, so that project basic photos have stable categories.
60. As a 維護者, I want to place the three fixed photo groups into user-created groups before saving initial settings, so that their presentation is configured rather than hard-coded.
61. As a 維護者, I want to configure each photo group’s slots, order, display names, stable prefixed IDs, and filling requirements, so that photo requirements can change without changing the fixed categories.
62. As a 維護者, I want every fixed photo group to retain at least one active slot, so that the category cannot become structurally empty.
63. As a 維護者, I want initial UAV six-view, GCS two-view, and environment overview slots, so that the system starts with the confirmed nine report-required photos while still allowing later configuration.
64. As a 維護者, I want all catalog edits validated and saved as one explicit operation, so that the global catalog cannot be partially updated.
65. As a 維護者, I want to be warned when leaving catalog settings with unsaved changes, so that global configuration is not lost.

66. As a 維護者, I want a self-declaration template tab inside project information settings, so that field definitions and their Word template remain in one administrative workspace.
67. As a 維護者, I want to select one exact DOCX as the current self-declaration template, so that the system never guesses among files in a folder.
68. As a 維護者, I want a predicted template checklist before the DOCX is ready, so that I know which current Tags must be created in Word.
69. As a 維護者, I want to create content controls and Tags manually in Word, so that document layout remains under my control.
70. As a 維護者, I want the system to scan saved DOCX content controls and compare them with the global field catalog, so that missing or incorrect controls are visible before sending the template to a customer.
71. As a 維護者, I want scan results to show field name, Tag, expected and actual count, type, XML synchronization, status, and nearby visible text when available, so that I can locate mistakes without relying on Word’s internal control ID.
72. As a 維護者, I want blank, unknown, historical, deactivated, unsupported, nested, or incorrectly counted Tags shown as explicit issues, so that a malformed template cannot become the approved standard.
73. As a 維護者, I want template placeholder text treated as empty based on OOXML state rather than matching its wording, so that each control may use different guidance text.
74. As a 維護者, I want actual example or test values inside a blank template reported as errors, so that customer forms are not distributed with unintended data.
75. As a 維護者, I want to explicitly create or update XML synchronization for repeated Tags, so that entering a value once in Word updates every mapped occurrence.
76. As a 維護者, I want synchronization to stop when repeated controls contain conflicting actual values, so that the system never chooses a value on my behalf.
77. As a 維護者, I want unknown content controls and unmanaged Custom XML left unchanged, so that the system modifies only structures it owns.
78. As a 維護者, I want approved data controls protected from deletion but still editable, so that customers can fill them without accidentally removing the control.
79. As a 維護者, I want to explicitly enter template editing mode to remove deletion locks, so that structural Word changes are deliberate.
80. As a 維護者, I want a changed field catalog to mark the approved template standard as needing update, so that template validity is always judged against current definitions.
81. As a 維護者, I want only a fully valid scan and synchronized repeated Tags to be saved as the current inspection standard, so that later imports can trust the template contract.
82. As a 維護者, I want the selected template path and approved checklist retained if the file is moved or deleted, so that the system reports the missing file rather than silently choosing another.

83. As a 檢測人員, I want to choose a parent storage folder with a Windows native folder picker, so that the local backend receives a usable project location.
84. As a 檢測人員, I want to enter a project display name and see the exact folder that will be created, so that I can avoid naming conflicts before creation.
85. As a 檢測人員, I want project names validated using the agreed Windows-compatible rules, so that the project folder can be created safely.
86. As a 檢測人員, I want to deliberately choose an active standard by name and version, so that the system does not silently select the newest or first version.
87. As a 檢測人員, I want chapter checkboxes generated only from the chosen standard, so that absent chapters never appear as hard-coded options.
88. As a 檢測人員, I want changing the selected standard to clear prior chapter selections, so that chapters from different standards cannot be mixed.
89. As a 檢測人員, I want to select at least one chapter from `6`, `8.1`, `8.2`, or any other chapter actually defined by the standard, so that every project has a non-empty inspection scope.
90. As a 檢測人員, I want every active project information field visible during creation, so that I can enter available information even when it is not creation-required.
91. As a 檢測人員, I want creation blocked only by missing creation-required fields, invalid provided values, invalid settings, or missing core selections, so that report-required and optional information may be completed later.
92. As a 檢測人員, I want a warning before first using an unlocked standard version, so that I understand successful creation will permanently lock its structure.
93. As a 檢測人員, I want project creation and first-use standard locking committed as one operation, so that neither a half-created project nor a falsely locked version remains after failure.
94. As a 檢測人員, I want the initial project to receive a permanent immutable ID, so that display name and folder name are not mistaken for identity.
95. As a 檢測人員, I want the project folder to contain its initial configuration, project basic photo areas, declaration areas, photo trash, and confirmed empty report structure, so that later milestones can extend the project without format migration.
96. As a 檢測人員, I want creation to refuse an existing target folder and leave all existing contents untouched, so that the system never overwrites unrelated files.
97. As a 檢測人員, I want successful creation to open the project workspace immediately, so that I can continue completing information.

98. As a 檢測人員, I want to open a project by choosing the folder containing its project configuration, so that moved or manually renamed folders remain usable.
99. As a 檢測人員, I want invalid or incomplete project folders rejected with specific errors and no automatic repair, so that the system does not mutate an unknown folder.
100. As a 檢測人員, I want opening a project to verify its bound standard still exists, so that the system never substitutes another version silently.
101. As a 檢測人員, I want the workspace header to show immutable project ID, current path, and bound standard, so that I always know which project is open.
102. As a 檢測人員, I want the first milestone workspace to show only Project Information and Inspection Scope tabs, so that unavailable testing and report features are not displayed.
103. As a 檢測人員, I want to rename the project display name without renaming its folder, so that an ordinary information edit cannot trigger a risky filesystem move.
104. As a 檢測人員, I want project information grouped and ordered according to the current global catalog, so that all projects immediately reflect administrative presentation changes.
105. As a 檢測人員, I want project values stored by stable field ID rather than group or display name, so that group and label changes preserve data.
106. As a 檢測人員, I want incompatible values retained and identified after a global type change, so that the system never deletes or guesses a conversion.
107. As a 檢測人員, I want to clear an incompatible value and enter a valid replacement while editing other fields normally, so that one catalog change does not block the entire project.
108. As a 檢測人員, I want deactivated fields with existing data to remain visible until cleared and saved, so that historical data remains controllable.
109. As a 檢測人員, I want empty deactivated fields and empty groups hidden, so that retired configuration does not clutter the project.
110. As a 檢測人員, I want report-required fields and photo slots continuously marked as incomplete without blocking ordinary saves, so that I can complete them later while understanding future report readiness.
111. As a 檢測人員, I want single-line, multiline, date, hourly Taipei date-time, and list values normalized only when creating or saving, so that editing remains natural while persisted values are consistent.

112. As a 檢測人員, I want to upload JPEG or PNG photos into configurable UAV, GCS, and ENV slots, so that the project contains its basic system and environment evidence.
113. As a 檢測人員, I want selected new or replacement photos previewed as unsaved changes, so that the existing photo is untouched until I save the project.
114. As a 檢測人員, I want replacing or removing a saved photo to move the old original into the project photo trash with a unique name, so that it is not permanently lost or overwritten.
115. As a 檢測人員, I want abandoning project changes to remove temporary photos and retain the current saved originals, so that canceling edits is safe.
116. As a 檢測人員, I want slot labels and order to follow the current global catalog while existing files retain their names until replacement, so that administrative renaming does not rewrite every project.

117. As a 檢測人員, I want to select a customer’s DOCX after the project exists, so that self-declaration import is optional and repeatable rather than required for creation.
118. As a 檢測人員, I want nested content controls to stop the entire import before the document is saved, so that unreliable content boundaries never produce partial data.
119. As a 檢測人員, I want unsupported controls, unknown Tags, and type errors listed while other valid fields remain available, so that one non-structural problem does not discard every useful value.
120. As a 檢測人員, I want empty controls and placeholder text ignored, so that importing a declaration never clears existing project information implicitly.
121. As a 檢測人員, I want document values compared with the current visible project state including unsaved manual edits, so that the change list represents what will actually change.
122. As a 檢測人員, I want only genuinely different normalized values shown in the import change list, so that I do not review noise.
123. As a 檢測人員, I want to select individual changes, select all, or select none, so that I control which document values enter the project.
124. As a 檢測人員, I want repeated Tag values normalized and merged when equal, so that duplicate controls do not create duplicate choices.
125. As a 檢測人員, I want conflicting repeated values to require an explicit choice only if I apply that field, so that I may skip the conflict and continue with other data.
126. As a 檢測人員, I want deactivated field values clearly marked and optionally applicable, so that an old declaration remains interpretable without reactivating the global field.
127. As a 檢測人員, I want confirming an import to update only the current unsaved project state, so that I can still review and edit values before the main save.
128. As a 檢測人員, I want only one confirmed but unsaved import at a time, so that two source documents cannot become mixed before saving.
129. As a 檢測人員, I want a confirmed document saved as the current original DOCX even when no values were selected, so that the source document record is independent of applied changes.
130. As a 檢測人員, I want saving a new current declaration to archive the previous original under a unique name, so that every completed import remains recoverable from the filesystem.
131. As a 檢測人員, I want removing the current declaration to archive the document without clearing values previously imported from it, so that document association and project data remain separate.
132. As a 檢測人員, I want canceling preview or abandoning project edits to delete only temporary documents, so that the saved current declaration and archive remain unchanged.
133. As a 檢測人員, I want the UI to show only the current declaration filename and confirmation time, so that the minimum version stays focused while archived files remain available through the filesystem.

134. As a 檢測人員, I want to add or remove selected chapters after project creation while retaining all chapter data, so that scope can change without destructive deletion.
135. As a 檢測人員, I want at least one chapter to remain selected, so that the project never has an empty inspection scope.
136. As a 檢測人員, I want selected chapters displayed in the bound standard’s order, so that checkbox order cannot alter the approved structure.
137. As a 檢測人員, I want pending scope changes clearly marked as unsaved and restored if abandoned, so that visible scope matches the current editing state.
138. As a 檢測人員, I want one Save Project action to commit name, information, scope, photos, and declaration changes together, so that related data cannot diverge.
139. As a 檢測人員, I want any failed project save to restore every JSON and file operation to the prior saved state while retaining my screen edits, so that I can correct the problem and retry safely.
140. As a 檢測人員, I want the application to warn before reload or navigation while project changes are unsaved, so that a browser action does not silently discard work.

## Implementation Decisions

### Product boundary and runtime

- The first milestone is a Windows-only, single-computer, single-operator browser application. It has no accounts, roles, authentication, network sharing, concurrent editing, conflict resolution, Electron, or Tauri.
- The local backend listens only on the loopback interface. Development runs Vite and FastAPI separately; production serves built frontend assets from FastAPI under the same origin.
- The homepage exposes four entry points: Create Project, Open Project, Inspection Standard Management, and Project Information Settings. Project Information Settings contains Field and Group plus Self-Declaration Template tabs.
- The project workspace exposes only Project Information and Inspection Scope in this milestone. Testing and Report tabs are not rendered as disabled placeholders.

### Technology and contract

- The backend uses Python 3.14, uv, FastAPI, Pydantic, Ruff, Pyright, and pytest. The frontend uses Node.js 24 LTS, pnpm, React, TypeScript strict mode, Vite, Ant Design, React Router Declarative Mode, TanStack Query, i18next, ESLint, Prettier, Vitest, React Testing Library, and Playwright.
- Pydantic and FastAPI OpenAPI are the only API schema source. Frontend API types are generated with openapi-typescript rather than duplicated manually.
- TanStack Query owns persisted server state. Unsaved forms, draft editor buffers, errata patches, import selections, pending files, and other local edits remain in React state／context／reducers until persistence succeeds.
- API failures use stable error codes, translation keys, field paths, and parameters. Backend exception text is diagnostic data, not user-facing copy.

### Backend module seams

- The backend is divided into deep modules for inspection standards, project information catalog, self-declaration OOXML, project lifecycle, project file transactions, and Windows picker integration. Routes coordinate use cases but do not manipulate JSON, XPath, ZIP parts, or filesystem paths directly.
- Shared configuration and project data are represented by validated Pydantic models and serialized as complete JSON documents. There is no database and no format migration layer in this milestone.
- Complete JSON documents are written through same-directory temporary files and atomic replacement. Multi-file project creation, project save, first-use standard locking, and errata archive/update use explicit transaction plans with rollback of only changes created by the current operation.
- Frontend code never receives authority to read or write arbitrary local files. All paths, JSON, DOCX, and photo operations pass through backend use cases.

### Inspection standard model and lifecycle

- Each standard version is a separate complete JSON document. Its formal identity is the combination of `standard_id` and `version`; filenames are storage details.
- Standard status is `draft`, `active`, or `inactive`, separate from `structure_locked`. New standards and copied versions begin as unlocked drafts.
- Drafts may contain incomplete or temporarily conflicting identifiers. Activation performs complete validation and never partially activates content.
- A chapter is a flat ordered structure with readable chapter ID, name, and ordered test items. There are no nested chapters.
- A test item contains readable stable ID, name, one or both fixed targets UAV／GCS, multiline purpose, multiline method, an ordered non-empty criteria list, and `AND` or `OR` criteria logic.
- Draft field edits save on focus loss. Structural operations save immediately. Switching the selected editor node waits for any pending save; failure keeps the current selection and buffer.
- The first successful project creation using a version atomically sets `structure_locked` and `locked_at`. Locked versions cannot return to draft, change identity or structure, or be deleted.
- Errata is a separate operation over locked versions, represented in the frontend as sparse text patches. It may change only approved textual fields and atomically archives the complete previous JSON before replacing current text.

### Global project information catalog

- The catalog is one live, unversioned global definition shared by every project. Projects never store a catalog snapshot.
- The catalog tree has exactly group → field → photo slot. Groups cannot contain subgroups. Only photo-group fields contain slots.
- Groups use system-generated stable IDs assigned by the backend on first save and never shown in the frontend. General fields use system-generated stable IDs assigned by the backend on first save and never shown in the frontend; existing handwritten IDs (including fixed photo groups and seed data) are kept as-is. Photo slots use stable readable IDs that become immutable after first save. Presentation names and order remain editable.
- Project values are flat by field ID. Photo-group values alone map stable slot IDs to project-relative photo information.
- General field types are single-line text, multiline text, date, hourly Taipei date-time, and name／text list. Photo groups are system-required special fields and cannot convert to or from other types.
- Filling requirement is one of required on creation, required before formal report, or optional. Rules remain in the live catalog; projects store values rather than a copied rule.
- Fields are deactivated rather than permanently deleted. Existing values remain visible and editable until explicitly cleared and saved; reactivation restores normal visibility.
- Initial configuration contains fixed UAV, GCS, and ENV photo groups with nine initial report-required slots. The groups cannot be deleted or deactivated, but slots and their order, labels, active state, and requirements are configurable.
- Catalog changes are staged in the frontend and saved only through one explicit, whole-catalog validation and write.
- The fields-and-groups tab uses a left group-navigation sidebar with a right long form: the sidebar lists each group display name with field count, scrolls to the group on click, and holds the add-group button plus a per-group add-field shortcut; the save bar is sticky at the top; the page uses a page-scoped full-width layout breaking the 880px centered constraint.
- The fields-and-groups tab offers import-from-template preview: scan the current template, group unknown Tags by first dotted segment (dotless Tags in one trailing group), and preview per-group created versus overwritten fields without writing; groups order by earliest in-document appearance and fields within each group follow document order rather than alphabetical sorting; display names come from Word titles (Tag when untitled), plain-text maps to single-line text and date maps to date, existing Tags are marked overwrite with display names rewritten from titles; confirming saves the whole catalog through existing validation, canceling writes nothing. When no template is selected, the preview shows a reminder to choose the template path on the Self-Declaration Template page instead of a generic error, with no file picker on this page.

### Self-declaration template management and OOXML

- The system stores one explicitly selected current template path plus one current approved inspection standard. It never guesses a DOCX by scanning a directory and does not maintain template version history in this milestone.
- The expected checklist derives from active text fields that have a current Tag. Maintainers continue to create controls and enter Tags manually in Word.
- Scanning covers plain-text content controls in ordinary body paragraphs and table cells. Title is display-only and does not participate in mapping. Headers, footers, text boxes, footnotes, rich text, checkboxes, dates, and other control types are outside the import contract.
- The OOXML module has four public responsibilities: read-only scan／validation, synchronization plan generation, targeted package application, and package integrity／round-trip verification. API and project services exchange structured results and never manipulate raw XML.
- The implementation uses standard ZIP handling and lxml targeted edits. System Custom XML uses the fixed namespace `urn:uavshield:project-fields:v1`; XPath identities use immutable field IDs. `python-docx` is not used for content controls or XML Mapping.
- Repeated supported controls for one Tag share one system Custom XML node, `storeItemID`, and field XPath. Conflicting non-placeholder values stop synchronization.
- `w:showingPlcHdr` defines placeholder state; visible placeholder wording is never compared. `w:lock` with `sdtLocked` protects approved controls from deletion while allowing editing.
- Nested controls are a structural error that stops the whole customer-document import before any file or value becomes pending. Other unsupported or unknown controls are reported while valid fields continue to preview.
- Unknown controls, unknown package parts, and unmanaged Custom XML are preserved and never rebuilt.

### Windows picker integration

- Folder and DOCX selection use tkinter filedialog inside a short-lived Windows spawn subprocess. Tk never runs in the FastAPI event loop or arbitrary request thread.
- One backend picker service owns a process-wide busy lock and active process across all picker operations. A second request returns HTTP 409 with the stable `picker_busy` code rather than opening another window.
- The subprocess enables Per-Monitor DPI Awareness V2 before creating any window and returns structured selected, canceled, or error results over Pipe IPC. FastAPI waits from a worker thread so unrelated requests continue.
- The backend resolves and revalidates every returned path. Dialog filters are convenience only, never the trust boundary.
- Production runs one Uvicorn worker without reload and with a finite graceful shutdown timeout. Shutdown terminates an active picker subprocess. The frontend treats connection interruption during shutdown as recoverable and does not assume every failure body is JSON.

### Project creation and opening

- Project creation requires a valid Windows-compatible display name, a selected parent folder, an explicitly chosen active standard version, at least one chapter, valid provided values, and every current creation-required value.
- Creation displays all active fields, including report-required and optional fields, but does not import a self-declaration document.
- The project receives an immutable generated ID. Its display name may later change without renaming the folder. The project configuration does not store its own absolute path.
- The project folder, initial configuration, required basic-photo and declaration storage, photo trash, and confirmed empty report draft／final／recovery structure are created as one operation. Test-evidence storage is not created before that feature exists.
- First use of a standard locks the standard within the same operation. Failure removes only the newly created incomplete project folder and reverses only the new lock attempt.
- Opening uses a native folder picker and validates the selected root, project configuration, immutable ID, required structure, and bound standard identity. Invalid folders are never created, repaired, or modified automatically.
- A moved or externally renamed project folder remains valid because identity comes from project content rather than path or folder name.

### Project editing and save transaction

- The project header shows immutable project ID, current folder path, and bound standard. Project Information and Inspection Scope share one unsaved state and one Save Project operation.
- Text normalization happens when creating, comparing imports, or saving, not on every keystroke. Dates and Taipei hourly date-times use the formats defined in the domain glossary.
- Type-incompatible old values are preserved and displayed with an error. Users explicitly clear and replace them; unrelated values remain editable and savable.
- Scope stores selected chapter IDs only and follows standard chapter order. At least one chapter must remain selected. Deselecting never deletes chapter data.
- New and replacement photos stay temporary until Save Project succeeds. Replaced or removed originals move to category-specific project trash with unique names. Abandoning changes deletes only temporary files.
- This milestone supports selecting, previewing, replacing, removing, and saving basic photos, but not the later non-destructive crop, rotation, annotation, undo, or redo editor.
- Save Project builds one transaction containing configuration replacement, new files, current-file replacement, declaration archive moves, and photo trash moves. Any failure rolls back every part and keeps the frontend edits available for retry.

### Customer self-declaration import

- Import begins only after a project exists. The selected customer DOCX is scanned without modifying it.
- Tag mapping uses current and historical catalog Tags to stable field IDs. Only currently compatible text fields produce applicable values.
- Normalized document values are compared with the current frontend project state, including unsaved manual edits. Empty or equal values do not appear and never clear saved values.
- The preview contains selected applicable changes plus explicit warnings and unapplied items. Users may apply all, none, or individual values and resolve repeated-value conflicts only for fields they choose to apply.
- Confirming preview stores the untouched DOCX as a temporary pending project change and applies selected values only to the unsaved frontend state. It is not durable until Save Project succeeds.
- Only one confirmed unsaved import may exist. Saving promotes the new original as current and archives the previous current original with a unique name. Canceling or abandoning removes only the pending temporary file.
- Removing the current declaration is also a pending project change. Saving archives the document and clears its association without clearing project values.

### UI behavior and accessibility

- Ant Design supplies behavior-complete primitives, while the product theme avoids unnecessary cards and decorative explanation text.
- Every status that uses color also includes a textual label. Validation errors are associated with fields and focus or navigate to the first error where practical.
- Standard editing, catalog editing, project editing, and template approval each follow their confirmed explicit or automatic save rules; one workspace must not accidentally inherit another workspace’s save semantics.
- User-facing copy, validation messages, button labels, warnings, and picker guidance use i18n keys and Traditional Chinese resources, never hard-coded JSX or backend prose.

## Testing Decisions

### Testing philosophy

- Tests assert observable behavior and persisted outcomes rather than private React state, route helper calls, XPath helper functions, or internal class structure.
- The preferred seam is the highest practical seam. The main suite drives the real browser UI through the real FastAPI API against isolated temporary shared data and project roots.
- Narrow tests exist only for external package boundaries, deterministic fault injection, or state combinations that are prohibitively slow or unreliable through the complete UI.
- Every test creates and owns its temporary files. Tests never read or modify a developer’s real shared configuration, project folders, declarations, or photos.

### Primary full-system seam

- Playwright drives the real React application and real FastAPI backend with deterministic isolated storage.
- The full-system suite covers at least one complete path through standard creation／activation, catalog configuration, project creation, project save／reopen, template scan, declaration import, photo replacement, scope change, and rollback-visible failure.
- Automated full-system tests inject a deterministic picker implementation behind the same picker service interface. They do not open or automate native Windows dialogs.
- Full-system assertions inspect both visible user outcomes and durable JSON／file results, but do not depend on private frontend or backend implementation.

### OOXML seam

- OOXML integration tests feed complete DOCX fixtures through public scan, validation, synchronization-plan, and package-application operations.
- Fixtures cover body and table controls, duplicate Tags, placeholders, blank Tags, unsupported controls, nested controls, conflicting values, historical／unknown Tags, unmanaged Custom XML, and pre-existing mappings.
- Package tests verify targeted changes, idempotent repeated updates, preservation of unknown parts, and no output modification when validation fails.
- A controlled Windows round-trip checklist validates Microsoft Word opening, editing, synchronization, saving, reopening, lock semantics, and lack of repair warnings. It is not required for every ordinary unit-test run.
- The completed 2026-10-28 OOXML spike is prior art and evidence for these tests.

### Native picker seam

- Picker service tests use fake Process and Pipe collaborators and never open or control native UI.
- Tests cover selected, canceled, busy, invalid paths, unreadable targets, child errors, abnormal exits, cleanup after every result, and shutdown with an active child.
- A controlled Windows checklist covers visible dialogs, manual selection and cancellation, filtering, foreground limitations, DPI clarity, health responsiveness, double-request rejection, repeated use, and shutdown cleanup.
- The completed 2026-10-28 Windows picker spike is prior art and evidence for these tests.

### Backend and filesystem fault tests

- pytest tests standard lifecycle validation, version sorting, first-use locking, errata patch restrictions, catalog validation, value normalization, import comparison, and project opening validation through public application services or API operations.
- Fault-injection tests cover temporary write failure, atomic replacement failure, archive move failure, photo trash move failure, standard lock failure, DOCX lock, malformed JSON, malformed DOCX, and rollback cleanup.
- Assertions require that pre-existing user files remain untouched, incomplete newly created project material is removed, and frontend-retry data remains available through the API result.

### Frontend tests

- Vitest and React Testing Library cover complex editor transitions, save-status behavior, unsaved-leave protection, validation focus, status text plus color, and accessible field labeling where full browser scenarios would be disproportionate.
- Frontend tests interact through labels, roles, and user actions. They do not assert component instances, hook call order, reducer internals, or styling implementation.
- Generated OpenAPI types and TypeScript strict mode must pass as part of every frontend verification run.

## Out of Scope

- Test-item execution, completion states, criteria selection, final determination, common inspection sections, operation scenario templates, scenario write-back, or decision-tree editing.
- Test-item evidence photos, evidence files, evidence directory design, or measurement logs.
- Non-destructive photo editing, arbitrary rotation, cropping, annotation rectangles, undo, or redo.
- Report-template management, report content-control catalog, draft／formal Word report generation, report history UI, Word opening, or report layout.
- User accounts, authentication, authorization, audit identities, signatures, roles, multiple simultaneous operators, multi-tab synchronization, conflict resolution, LAN access, or remote server deployment.
- Database storage, configuration-format migrations, compatibility layers for obsolete project formats, or automatic repair of unsupported files.
- macOS, Linux, Electron, Tauri, browser extensions, mobile layouts, or cross-platform native-picker abstractions.
- Recent project lists, automatic filesystem scanning for projects, archived declaration browsing, template history browsing, errata-history browsing, or restoration UI.
- Permanent deletion of project-information fields, automatic cross-project impact scans, or automatic value conversion after field-type changes.
- Final packaging with PyInstaller／Nuitka, Windows installer design, embedded Python runtime, one-click launcher UX, CI provider, or automated release pipeline.

## Further Notes

- `GLOSSARY.md` is the canonical domain vocabulary. This spec is the detailed behavior source for this milestone, while the ADR set remains authoritative for irreversible architecture and persistence choices.
- The technology baseline and both 2026-10-28 validation records are primary engineering inputs. The OOXML and native-picker results are proven constraints, not suggestions to re-evaluate during ordinary implementation.
- The repository currently contains planning documents but no formal frontend or backend application. Ticket breakdown should therefore begin with the smallest runnable vertical foundation and then deliver demonstrable end-to-end behavior rather than separate backend-only and frontend-only phases.
- Actual customer field definitions, current Tags, self-declaration template content, and inspection-standard content are administrator-managed data. Development and automated testing use controlled fixtures rather than hard-coding one customer form into the product.
- After approval, `/to-tickets` must split this spec into tracer-bullet tickets with explicit blocking edges. Each ticket must fit a fresh implementation context and preserve a runnable product state.
