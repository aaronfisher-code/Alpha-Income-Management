export interface Permission {
  permissionID: number;
  permissionName: string;
}

export interface Employment {
  employmentID?: number;
  userID: number;
  storeID: number;
}

export interface UserPermissionDTO {
  userID: number;
  permissionID: number;
}

export interface Store {
  storeID: number;
  storeName: string;
  storeHours: number;
}

export interface User {
  userID: number;
  username: string;
  password: string | null;
  first_name: string;
  last_name: string;
  nickname: string | null;
  role: string | null;
  bgColour: string;
  textColour: string;
  inactiveDate: string | null;
  employments?: Employment[];
  permissions?: Permission[];
}

export interface EODDataPoint {
  existsInDB: boolean;
  date: string; // YYYY-MM-DD
  storeID: number;
  cashAmount: number;
  eftposAmount: number;
  amexAmount: number;
  googleSquareAmount: number;
  chequeAmount: number;
  medschecks: number;
  stockOnHandAmount: number;
  scriptsOnFile: number;
  smsPatients: number;
  tillBalance: number;
  runningTillBalance: number;
  notes: string;
  // Client-only calculated flags matching EODDataPoint.java @JsonIgnore fields
  tillTakingsAvailable?: boolean;
  runningTillBalanceAvailable?: boolean;
}

export interface TillReportDataPoint {
  storeID: number;
  assignedDate: string; // YYYY-MM-DD
  periodStartDate?: string | null;
  periodEndDate?: string | null;
  key: string;
  quantity: number;
  amount: number;
}

export interface AccountPaymentContact {
  contactID: number;
  contactName: string;
  storeID: number;
  accountCode: string;
  totalValue?: number;
}

export interface AccountPayment {
  contactName: string;
  contactID: number;
  storeID: number;
  invoiceNumber: string;
  invDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  description: string;
  quantity: number;
  unitAmount: number;
  accountAdjusted: boolean;
  accountCode: string;
  taxRate: string;
}

export interface InvoiceSupplier {
  contactID: number;
  supplierName: string;
  storeID: number;
}

export interface Invoice {
  supplierName: string;
  storeID: number;
  supplierID: number;
  invoiceNo: string;
  invoiceDate: string; // YYYY-MM-DD
  dueDate: string | null;
  description: string;
  quantity: number;
  unitAmount: number;
  importedInvoiceAmount: number;
  variance: number;
  credits: number;
  totalAfterCredits: number;
  notes: string;
  invoiceExists: boolean;
  importExists: boolean;
  creditExists: boolean;
  reconciliationType?: 'INVOICE' | 'CREDIT';
  reconciliationStale?: boolean;
  referenceInvoiceNo?: string | null;
}

export interface Credit {
  creditID: number;
  supplierName: string;
  supplierID: number;
  storeID: number;
  creditNo: string;
  creditDate: string; // YYYY-MM-DD
  referenceInvoiceNo: string | null;
  creditAmount: number;
  notes: string;
  zOfficeAmount?: number | null;
  zOfficeStatus?: string | null;
  readOnly?: boolean;
  sourceSystem?: 'ALPHA' | 'Z' | 'ALPHA+Z';
}

export interface CellDataPoint {
  assignedDate: string | null;
  category: string;
  subCategory: string;
  quantity: number;
  amount: number;
}

export interface BASCheckerDataPoint {
  date: string; // YYYY-MM-01
  storeID: number;
  cashAdjustment: number;
  eftposAdjustment: number;
  amexAdjustment: number;
  googleSquareAdjustment: number;
  chequeAdjustment: number;
  medicareAdjustment: number;
  totalIncomeAdjustment: number;
  cashCorrect: boolean;
  eftposCorrect: boolean;
  amexCorrect: boolean;
  googleSquareCorrect: boolean;
  chequeCorrect: boolean;
  medicareCorrect: boolean;
  totalIncomeCorrect: boolean;
  gstCorrect: boolean;
  basDailyScript: number;
}

export interface BudgetAndExpensesDataPoint {
  date: string; // YYYY-MM-01
  storeID: number;
  monthlyRent: number;
  dailyOutgoings: number;
  buildingOutgoings: number;
  monthlyLoan: number;
  cpaIncome: number;
  lanternIncome: number;
  otherIncome: number;
  atoGSTrefund: number;
  monthlyWages: number;
}

export type TargetNameKey =
  | 'NoOfScripts'
  | 'OTCCustomer'
  | 'GPDollar'
  | 'ScriptsOnFile'
  | 'MedsChecks'
  | 'SMSPatients';

export interface DBTargetDatapoint {
  date: string; // YYYY-MM-01
  storeID: number;
  targetName: TargetNameKey;
  target1Growth: number;
  target1Actual: number;
  useTarget1Growth: boolean;
  target2Growth: number;
  target2Actual: number;
  useTarget2Growth: boolean;
}

export interface TargetDataPoint {
  date: string; // YYYY-MM-DD
  actual: number;
  target1: number;
  target2: number;
}

export interface Shift {
  shiftID: number;
  storeID: number;
  userID: number;
  shiftStartTime: string; // HH:mm:ss
  shiftEndTime: string; // HH:mm:ss
  shiftStartDate: string | null; // YYYY-MM-DD (null on cancellation mod)
  shiftEndDate: string | null;
  thirtyMinBreaks: number;
  tenMinBreaks: number;
  repeating: boolean;
  daysPerRepeat: number;
  password?: string | null;
  first_name?: string;
  last_name?: string;
  nickname?: string | null;
  role?: string | null;
  profileBG?: string;
  profileText?: string;
  originalDate?: string | null;
}

export interface ShiftSegment {
  shift: Shift;
  displayDate: string;
  startTime: string; // HH:mm:ss
  endTime: string; // HH:mm:ss
  onLeave: boolean;
  leaveRequest?: LeaveRequest;
  isModified?: boolean;
  modifiedFields?: {
    user?: boolean;
    startTime?: boolean;
    endTime?: boolean;
  };
}

export interface SpecialDateObj {
  eventID?: number;
  eventDate: string; // YYYY-MM-DD
  storeStatus: 'Public Holiday' | 'Open' | string;
  note: string;
}

export interface LeaveRequest {
  leaveID: number;
  storeID: number;
  userID: number;
  employeeFirstName: string;
  employeeLastName: string;
  employeeRole: string;
  fromDate: string; // YYYY-MM-DD HH:mm:ss
  toDate: string; // YYYY-MM-DD HH:mm:ss
  leaveType: string;
  leaveReason: string;
}

export interface MonthlySummaryDataPoint {
  date: string; // YYYY-MM-DD or "Total" / "Average"
  dayDuration: number;
  noOfScripts: number;
  noOfCustomers: number;
  noOfItems: number;
  noOfOtcItems: number;
  itemsPerCustomer: number;
  otcPerCustomer: number;
  dollarPerCustomer: number;
  otcDollarPerCustomer: number;
  totalIncome: number;
  gpDollar: number;
  gpPercent: number;
  rent: number;
  wages: number;
  outgoings: number;
  zReportProfit: number;
  runningZProfit: number;
  tillBalance: number;
  runningTillBalance: number;
  tillBalanceAvailable: boolean;
  runningTillBalanceAvailable: boolean;
}

// Z-Data & Document AI models
export interface ZConnectionStatus {
  siteId: string;
  storeId: number;
  connected: boolean;
  connectedSinceUtc?: string | null;
}

export interface ZConnectionTest {
  siteId: string;
  storeId: number;
  agentConnected: boolean;
  sqlQuerySucceeded: boolean;
  operation: string;
  rowCount: number;
  fromDate: string;
  toDateExclusive: string;
  generatedUtc: string;
  elapsedMs: number;
  message: string;
}

export interface ZInvoiceLookupRow {
  invoiceNumber: string;
  receivedDate?: string | null;
  supplierName?: string | null;
  amountIncludingGst: number;
}

export interface DriveStatus {
  configured: boolean;
  connected: boolean;
  account: string | null;
  scannerConfigured: boolean;
}

export interface DriveFolder {
  id: string;
  name: string;
}

export type FolderKind = 'INVOICE' | 'STATEMENT';

export interface WatchFolder {
  id: number;
  folderId: string;
  folderName: string;
  kind: FolderKind;
}

export interface WatchFolderInput {
  folderId: string;
  folderName: string;
  kind: FolderKind;
}

export interface ScanSchedule {
  enabled: boolean;
  intervalMinutes: number;
  nextRunAt: string | null;
  lastRunAt: string | null;
  running: boolean;
  lastError: string | null;
}

export type BatchKind = 'INVOICE_BATCH' | 'STATEMENT';
export type BatchStatus =
  | 'QUEUED'
  | 'SCANNING'
  | 'REVIEW_REQUIRED'
  | 'FAILED'
  | 'COMPLETED'
  | 'DISMISSED';

export interface BatchSummary {
  id: number;
  kind: BatchKind;
  status: BatchStatus;
  sourceLabel: string;
  documentCount: number;
  transactionCount: number;
  createdAt: string;
  error: string | null;
}

export type PdfEvidenceField = 'SUPPLIER' | 'REFERENCE' | 'DATE' | 'AMOUNT';

export interface PdfEvidenceLocation {
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  pageWidth: number;
  pageHeight: number;
}

export interface FieldConfidences {
  supplier: number;
  reference: number;
  date: number;
  dueDate?: number;
  type: number;
  amount: number;
}

export interface ScannedInvoice {
  sourceFile: string;
  supplierName: string;
  invoiceNo: string;
  invoiceDate: string | null;
  dueDate: string | null;
  documentType: 'INVOICE' | 'CREDIT';
  amountCents: number;
  fieldConfidences: FieldConfidences;
  dueDateEstimated?: boolean;
}

export interface ExtractedDocument {
  id: number;
  fileName: string;
  rows: ScannedInvoice[];
  evidenceByRow: Array<Partial<Record<PdfEvidenceField, PdfEvidenceLocation>>>;
  periodStart: string | null;
  periodEnd: string | null;
  statementAmountCents: number | null;
  statementAmountConfidence: number | null;
  error: string | null;
  entered: boolean;
}

export interface BatchDetail {
  batch: BatchSummary;
  documents: ExtractedDocument[];
}

export interface StatementInvoice {
  documentId: number;
  rowIndex: number;
  values: ScannedInvoice;
  notes: string;
}

export interface StatementComparison {
  enteredRows: ScannedInvoice[];
  pendingDocuments: number;
  enteredInvoices: StatementInvoice[];
}

export interface EnteredDocument {
  documentId: number;
  invoiceDate: string | null;
  rows: ScannedInvoice[];
}

export interface StatementInvoiceEdit {
  originalSupplierName: string;
  originalInvoiceNo: string;
  documentType: 'INVOICE' | 'CREDIT';
  values: ScannedInvoice;
  notes: string;
}

export interface StatementInvoiceSelection {
  rowIndex: number;
  documentId: number;
  supplierName: string;
  invoiceNo: string;
  documentType: 'INVOICE' | 'CREDIT';
}

export interface StatementCompletion {
  edits: StatementInvoiceEdit[];
  selections: StatementInvoiceSelection[];
}

export type ReconciliationStatus =
  | 'MATCHED'
  | 'WITHIN_TOLERANCE'
  | 'AMOUNT_MISMATCH'
  | 'NOT_IN_Z_OFFICE'
  | 'AMBIGUOUS'
  | 'NEEDS_REVIEW'
  | 'MISSING_SCANNED_INVOICE'
  | 'WAITING_FOR_INVOICES'
  | 'ACCEPTED'
  | 'SAVED';

export interface InvoiceReconciliationRow {
  rowKey: string;
  batchId: number;
  documentId: number;
  rowIndex: number;
  sourceFile: string;
  scanned: ScannedInvoice;
  expectedAmountCents: number | null;
  varianceCents: number | null;
  matchedReference: string | null;
  matchedInvoice?: Invoice | null;
  matchedStatementInvoice?: StatementInvoice | null;
  ambiguousCandidates?: StatementInvoice[];
  status: ReconciliationStatus;
  notes: string;
  evidence?: Partial<Record<PdfEvidenceField, PdfEvidenceLocation>>;
  customSupplierName?: string;
}

export interface ClientConfig {
  zLiveEnabled: boolean;
  version: string;
  mockMode: boolean;
  isShopDevice?: boolean;
  allowPasswordLogin?: boolean;
  shopAuthMethod?: 'mtls' | 'fallback' | 'mock' | 'dev' | null;
  shopDeviceLabel?: string | null;
  fallbackExpiresAt?: string | null;
  passkeyEnabled?: boolean;
  shopIdleTimeoutMs?: number;
}

export interface PasskeySummary {
  id: number;
  userId: number;
  deviceName: string;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface PasskeyInviteSummary {
  tokenHash: string;
  userId: number;
  createdByUserId: number;
  deviceLabel: string;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface PasskeyInviteCreated {
  token: string;
  tokenHash: string;
  userId: number;
  username: string;
  displayName: string;
  deviceLabel: string;
  expiresAt: string;
}

export interface PasskeyInvitePreview {
  valid: boolean;
  reason: string | null;
  userId: number | null;
  username: string | null;
  displayName: string | null;
  deviceLabel: string | null;
  expiresAt: string | null;
}

export interface UserPasskeyAdminInfo {
  userId: number;
  requirePasskeyAlways: boolean;
  passkeys: PasskeySummary[];
  invites: PasskeyInviteSummary[];
}

export interface ShopFallbackSummary {
  tokenHash: string;
  label: string;
  createdByUserId: number;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface ShopFallbackCreated {
  token: string;
  tokenHash: string;
  label: string;
  expiresAt: string;
}

export interface SessionMeResponse {
  user: User;
  permissions: Permission[];
  stores: Store[];
}
