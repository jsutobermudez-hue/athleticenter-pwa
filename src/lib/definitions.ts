import type { Timestamp } from 'firebase/firestore';

export type NotificationCategory = 'Pedidos' | 'Cotizaciones' | 'Clientes' | 'Inventario' | 'Facturación' | 'Despacho' | 'Usuarios' | 'Soporte';
export const notificationCategories: NotificationCategory[] = ['Pedidos' , 'Cotizaciones' , 'Clientes' , 'Inventario' , 'Facturación' , 'Despacho' , 'Usuarios' , 'Soporte'];

export const ALL_ORDER_STATUSES: OrderStatus[] = [
  'Borrador',
  'Pendiente',
  'Aprobado',
  'En Preparación',
  'Completado',
  'Despachado',
  'Entregado',
  'En Verificación',
  'Pagado',
  'Cancelado',
  'Rechazado'
];

export interface Auditable {
  id?: string;
  createdBy?: string;
  createdAt?: Timestamp;
  updatedBy?: string;
  updatedAt?: Timestamp;
}

export interface OrderHistoryEvent {
  id: string;
  stage: 'Creado' | 'Aprobado' | 'Picking' | 'Embalado' | 'Despachado' | 'Entregado' | 'Cancelado' | 'Nota' | 'Editado';
  title: string;
  description: string;
  timestamp: any;
  actorName: string;
  actorRole?: string;
  metadata?: {
    carrier?: string;
    trackingNumber?: string;
    packageCount?: number;
    imageUrl?: string;
    receivedBy?: string;
    justification?: string;
  };
}

export interface GroupChannel {
  id: string;
  name: string;
  description: string;
  iconName?: string;
  rolesAllowed?: string[];
  membersCount?: number;
  lastMessage?: string;
  lastMessageAt?: Timestamp;
  createdBy?: string;
  isSystemDefault?: boolean;
  createdAt?: Timestamp;
}

export interface GroupChatMessage {
  id: string;
  channelId: string;
  senderId: string;
  senderName: string;
  senderRole?: string;
  senderAvatarUrl?: string;
  body: string;
  orderIdRef?: string;
  attachments?: { url: string; type: 'image' | 'pdf' }[];
  createdAt: any;
}

export interface User extends Auditable {
  id: string;
  name: string;
  email: string;
  role: 'superadmin' | 'gerencia' | 'admin' | 'ventas' | 'deposito' | 'cliente';
  status: 'Activo' | 'Pendiente' | 'Inactivo';
  associatedCustomerId?: string; 
  avatarUrl?: string;
  identityCard?: string;
  phone?: string;
  address?: string;
  assignedZone?: string;
  socialMedia?: string;
  salesGoal?: number;
  commissionRate?: number;
  salesManagerId?: string;
  salesManagerName?: string;
  salesManagerCommissionRate?: number;
  pushSubscriptions?: any[];
  displayName?: string;
  whatsappPhone?: string;
  phoneNumber?: string;
  receiveDailyBriefing?: boolean;
}

export interface Product extends Auditable {
  sku: string;
  ean?: string;
  name: string;
  brand?: string;
  model?: string;
  features?: string;
  category: string;
  discipline?: string;
  stockLevel: number;
  minStockThreshold?: number;
  price: number;
  priceCashUSD: number;
  priceEarly7d?: number;
  priceEarly15d?: number;
  cost: number;
  lastPurchaseRate?: number;
  lastPurchaseDate?: Timestamp;
  imageUrl?: string;
  imageUrls?: string[];
  userId: string;
  activeOfferIds?: string[];
  hasSizes?: boolean;
  sizes?: { [key: string]: number } | null;
  warehouseLocation?: string; 
  lastSoldAt?: Timestamp; 
  totalSold?: number;
}

export interface TreasurySnapshot {
    bcvDiscountPercent: number;
    earlyPayment7dPercent: number;
    earlyPayment15dPercent: number;
    bcvRate: number;
    snapshotDate?: Timestamp | Date;
}

export interface Order extends Auditable {
  id: string;
  customerId: string;
  customerName: string;
  customerRif?: string;
  customerPhone?: string;
  salespersonId: string;
  salespersonName: string;
  orderDate: Timestamp;
  totalAmount: number;
  amountPaid: number;
  totalCashReceived?: number;
  treasurySnapshot?: TreasurySnapshot;
  appliedDiscountPercent?: number;
  bcvDiscountSnapshot?: number;
  status: OrderStatus;
  receptionDate?: Timestamp;
  approvalDate?: Timestamp;
  pickupDate?: Timestamp;
  carrier?: string;
  carrierId?: string;
  trackingNumber?: string;
  internalTrackingNumber?: string;
  trackingUrlTemplate?: string;
  salespersonCommissionRate?: number;
  packageCount?: number;
  totalWeight?: number;
  dispatchImageUrl?: string;
  deliveryImageUrl?: string;
  deliveryNotes?: string;
  alertsSent?: string[];
  cancellationRequested?: boolean;
  cancellationNotes?: string;
  bypassMoraReason?: string;
  extensionDays?: number;
  extensionReason?: string;
  extensionApprovedBy?: string;
  hasDiscrepancy?: boolean;
  discrepancyAmount?: number;
  discrepancyReason?: string;
  digitalSignatureUrl?: string;
  isHistorical?: boolean;
  historicalInvoiceNumber?: string;
  lastEditedBy?: string;
  lastEditedByName?: string;
  lastEditedByRole?: string;
  lastEditedAt?: Timestamp | any;
  lastEditReason?: string;
  editCount?: number;
}

export type OrderStatus = 'Borrador' | 'Pendiente' | 'Aprobado' | 'En Preparación' | 'Completado' | 'Despachado' | 'Entregado' | 'Cancelado' | 'En Verificación' | 'Pagado' | 'Rechazado';

export interface OrderControlSettings {
  allowOrderEditing: boolean;
  allowSalespersonEditPending: boolean;
  updatedBy?: string;
  updatedByName?: string;
  updatedByRole?: string;
  updatedAt?: Timestamp | any;
}

export interface Invoice extends Auditable {
    id: string;
    orderId: string;
    customerId: string;
    customerName: string;
    salespersonId: string;
    salespersonName?: string;
    amountTotal: number;
    amountPaid: number;
    currency: 'USD';
    dueDate: Date | Timestamp;
    status: 'En Verificación' | 'Vencido' | 'Por Vencer' | 'Pagado';
    paidAt?: Timestamp;
    remainingBalance: number;
    remainingCreditDays: number;
    discountPercentage: number;
    statusText: string;
    customerPhone?: string;
    customerRif?: string;
    creditStartDate?: Date;
}

export interface Payment extends Auditable {
    id: string;
    orderId: string;
    amount: number;
    baseAmount: number;
    taxAmount?: number;
    discountAmount?: number;
    discountType?: 'none' | '7days' | '15days' | 'cash';
    retentionAmount?: number;
    retentionPercentage?: number;
    paymentDate: Date | Timestamp;
    method: 'Transferencia Bancaria' | 'Pago Móvil' | 'Zelle' | 'Binance Pay / USDT' | 'Binance Pay' | 'Binance' | 'Efectivo' | 'Punto de Venta' | 'Otro';
    referenceNumber: string;
    notes?: string;
    imageUrl?: string;
    retentionImageUrl?: string;
    status: 'pending_verification' | 'verified' | 'rejected';
    registeredBy: string;
    registeredByName: string;
    documentType: 'nota' | 'factura';
    accountingBase: 'bcv' | 'cash';
    incentivesApplied: boolean;
    relatedOrderIds?: string[];
    orderAllocations?: Array<{ orderId: string; orderNumber?: string; allocatedAmount: number }>;
    reconciliationNotes?: string;
    surplusAmount?: number;
    batchPaymentId?: string;
    batchTotalAmount?: number;
    batchOrderIds?: string[];
    batchSurplusAmount?: number;
    isTaxRetention?: boolean;
    retentionType?: 'iva_75' | 'iva_100' | 'islr';
    retentionVoucherNumber?: string;
    retentionFileUrl?: string;
    bankCommission?: number;
    reversedByUserId?: string;
    reversalReason?: string;
    reversedAt?: Timestamp;
}

export interface Customer extends Auditable {
  razonSocial: string;
  rif: string;
  address: string;
  email: string;
  phone: string;
  assignedSalespersonId: string;
  assignedSalespersonName: string;
  status: 'Activo' | 'Inactivo' | 'Pendiente';
  assignedZone?: string;
  lastOrderDate?: Timestamp;
  isTaxAgent?: boolean;
  retentionPercentage?: 75 | 100;
  creditLimit: number;
  creditUsed: number;
  creditBalance?: number;
}

export interface AuditLog extends Auditable {
    userId: string;
    userName: string;
    userRole?: string;
    action: string;
    humanReadableAction?: string;
    resource: 'users' | 'products' | 'system' | 'orders' | 'quotes' | 'invoices' | 'customers' | 'notifications';
    module?: 'billing' | 'inventory' | 'orders' | 'users' | 'settings' | 'quotes' | 'notifications' | 'system';
    resourceId?: string;
    details: string;
    severity: 'info' | 'warning' | 'critical';
    previousState?: any;
    newState?: any;
    ipAddress?: string;
}

export interface Quote extends Auditable {
  id: string;
  customerId: string;
  customerName: string;
  customerRif?: string;
  customerPhone?: string;
  salespersonId: string;
  salespersonName: string;
  quoteDate: Timestamp;
  expiryDate: Timestamp;
  totalAmount: number;
  status: QuoteStatus;
}

export type QuoteStatus = 'Borrador' | 'Enviada' | 'Aceptada' | 'Convertida' | 'Vencida' | 'Cancelada';

export interface FinancialSettings {
  bcvRate: number;
  ivaPercent: number;
  defaultBcvDiscount: number;
  defaultCommission: number;
  salesManagerCommission: number;
  adminCommission: number;
  defaultOverhead: number;
  earlyPayment7Days: number;
  earlyPayment15Days: number;
  roundingTolerance: number;
  overdueBlockDays: number;
  historicalDilutionFactor: number;
  stripeEnabled: boolean;
  targetProfitUSD?: number;
}

export interface OrderItem {
  id?: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  size?: string;
  picked?: boolean;
  customerId?: string;
  salespersonId?: string;
}

export interface OrderItemClient extends OrderItem {
  product: Product;
}

export interface Notification extends Auditable {
    userId: string;
    title: string;
    message: string;
    link?: string;
    isRead: boolean;
    category: NotificationCategory;
}

export interface PricingStrategy {
    costLanded: number;
    useGlobalSettings: boolean;
    strategy: 'smart_import' | 'target_price' | 'target_margin' | 'target_markup';
    targetMarginPercent?: number;
    targetMarkupPercent?: number;
    targetPriceUSD?: number;
    customCommission?: number;
    customAdminCommission?: number;
    customSalesManagerCommission?: number;
    customOverhead?: number;
    importDetails?: {
        factoryCost: number;
        chinaShipping: number;
        dimensions: { length: number, width: number, height: number };
        unitsPerBox: number;
        freightRatePerCBM: number;
        otherExpenses: number;
        customsTariffPercent?: number;
        portFeesPerUnit?: number;
        customsAgentFeesPerUnit?: number;
    };
    calculated: {
        priceListBCV: number;
        priceCashUSD: number;
        priceEarly7d: number;
        priceEarly15d: number;
        netProfitUSD: number;
        netMarginPercent: number;
        totalCommissionsUSD: number;
        adminOverheadUSD: number;
        landedCost: number;
    };
}

export interface Supplier extends Auditable {
  name: string;
  rif: string;
  email: string;
  phone: string;
  contactName: string;
  categories: string[];
  country: string;
  city: string;
  address: string;
  preferredTransport: 'Marítimo' | 'Aéreo' | 'Terrestre';
  leadTimeDays: number;
  paymentTerms: string;
  bankInfo: string;
  rating: number;
  status: 'Activo' | 'Inactivo';
  website?: string;
}

export interface SupplierPayment {
  id: string;
  amountUSD: number;
  date: string;
  paymentMethod: 'Transferencia SWIFT' | 'Zelle' | 'Binance' | 'Efectivo' | 'Otro';
  receiptUrl?: string;
  notes?: string;
}

export interface PurchaseOrder extends Auditable {
    supplierId: string;
    supplierName: string;
    originCountry: string;
    originCity: string;
    transportMode: 'Marítimo' | 'Aéreo' | 'Terrestre';
    status: 'Cotizando/Alibaba' | 'En Fabricación' | 'En Tránsito' | 'Aduana' | 'Recibido' | 'Cancelado' | 'Pendiente';
    items: PurchaseOrderItem[];
    totalCost: number;
    estimatedArrival?: Timestamp | null;
    receptionDate?: Timestamp | null;
    trackingNumber?: string;
    blNumber?: string;
    containerType?: '20HQ' | '40HQ' | '45HQ' | 'LCL (Carga Suelta)';
    totalCBM?: number;
    customsTariffsAmount?: number;
    importIvaAmount?: number;
    portFeesAmount?: number;
    customsAgentFeesAmount?: number;
    otherCustomsExpenses?: number;
    downPaymentAmount?: number;
    downPaymentStatus?: 'Pendiente' | 'Pagado';
    balancePaymentAmount?: number;
    balancePaymentStatus?: 'Pendiente' | 'Pagado';
    // NUEVOS CAMPOS IMPORTACIONES PRO & ALIBABA RADAR
    paymentMode?: 'standard_30_70' | 'free_installments';
    paymentsList?: SupplierPayment[];
    totalPaidUSD?: number;
    pendingBalanceUSD?: number;
    leadTimeDays?: number;
    quotationDate?: string;
    isStaleQuoteAlert?: boolean;
}

export interface PurchaseOrderItem {
    productId: string;
    sku: string;
    name: string;
    quantity: number;
    unitCost: number;
    landedUnitCost?: number;
    boxCount?: number;
    lengthCm?: number;
    widthCm?: number;
    heightCm?: number;
    cbmTotal?: number;
}

export interface Commission extends Auditable {
    orderId: string;
    paymentId: string;
    salespersonId: string;
    salespersonName: string;
    commissionDate: Timestamp;
    invoiceAmount: number;
    salespersonCommissionAmount: number;
    status: 'pendiente' | 'pagado';
    paymentReference?: string;
    commissionType?: 'vendedor' | 'gerencia' | 'admin';
    orderNumber?: string;
    customerName?: string;
    paymentMethod?: string;
    rateApplied?: number;
    paidAt?: Timestamp | Date;
}

export interface Offer extends Auditable {
  name: string;
  discountPercentage: number;
  isActive: boolean;
  fixedPriceUSD?: number;
  applicableBrand?: string;
  applicableCategory?: string;
  cashOnly?: boolean;
}

export interface StockHistory extends Auditable {
  productId: string;
  userId: string;
  userName: string;
  previousStock: number;
  newStock: number;
  change: number;
  reason: string;
}

export interface SentMessage extends Auditable {
    senderId: string;
    senderName: string;
    senderAvatarUrl?: string;
    subject: string;
    body: string;
    recipientSummary?: string;
    isRead?: boolean;
}

export interface DirectMessage extends Auditable {
    userId: string; 
    senderId: string;
    senderName: string;
    senderAvatarUrl?: string;
    subject: string;
    body: string;
    isRead: boolean;
}

export interface SentNotification extends Auditable {
    title: string;
    message: string;
    category: NotificationCategory;
    link?: string;
    recipientSummary: string;
}

export interface CompanyProfile extends Auditable {
    companyName: string;
    companyRif: string;
    companyAddress: string;
    logoUrl?: string;
    logoFit?: 'contain' | 'cover';
    loginBackgroundType?: 'color' | 'image';
    loginBackgroundValue?: string;
    loginOverlayEnabled?: boolean;
    loginOverlayColor?: string;
    loginOverlayOpacity?: number;
    loginBackgroundFit?: 'cover' | 'contain';
    loginShowBranding?: boolean;
    headerShowLogo?: boolean;
}

export interface CarrierContact {
  name: string;
  position: string;
  phone?: string;
  email?: string;
}

export interface Carrier extends Auditable {
  id: string;
  name: string;
  contacts: CarrierContact[];
  trackingUrlTemplate?: string;
  status: 'Activo' | 'Inactivo';
}

export interface QuoteItem {
  id?: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  size?: string;
}

export interface QuoteItemClient extends QuoteItem {
  product: Product;
}

export interface PriceBackupItem {
  productId: string;
  oldPrice: number;
  oldPriceCashUSD: number;
  oldPriceEarly7d: number;
  oldPriceEarly15d: number;
  oldCost: number;
  oldFactoryCost: number;
  oldChinaShipping: number;
}

export interface PriceAdjustmentHistory {
  id?: string;
  userId: string;
  userName: string;
  adjustmentPercent: number;
  syncType: 'bcv' | 'wac';
  brandFilter: string;
  categoryFilter: string;
  modelFilter: string;
  backups: PriceBackupItem[];
  createdAt: any; // ServerTimestamp
  isRestored?: boolean;
}

export interface StockMovement extends Auditable {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  type: 'ORDER_DEDUCTION' | 'MANUAL_ADJUSTMENT' | 'RESTOCK';
  quantity: number;
  previousStock: number;
  newStock: number;
  unitCostUSD: number;
  totalCostImpactUSD: number;
  unitPriceUSD: number;
  totalValuationImpactUSD: number;
  orderId?: string;
  invoiceNumber?: string;
  salespersonId?: string;
  salespersonName?: string;
  timestamp: Timestamp | any;
  createdBy: string;
}

export interface ExpenseRecord extends Auditable {
  id: string;
  concept: string;
  category: 'Nómina' | 'Alquiler/Servicios' | 'Logística/Fletes' | 'Comisiones' | 'Marketing' | 'Insumos' | 'Gastos Operativos' | 'Otros';
  isFixed: boolean;
  amountUSD: number;
  amountBS?: number;
  bcvRate?: number;
  date: string; // YYYY-MM-DD
  paymentStatus: 'PAID' | 'PENDING';
  periodicity?: 'mensual' | 'semanal' | 'diario' | 'unico';
  createdBy?: string;
}

export interface CommissionRecord extends Auditable {
  id: string;
  orderId: string;
  orderNumber?: string;
  invoiceNumber?: string;
  paymentId: string;
  clientName: string;
  salespersonId: string;
  recipientUserId: string;
  recipientName?: string;
  recipientRole: 'SALESPERSON' | 'SALES_MANAGER' | 'ADMIN';
  paymentAmountUSD: number;
  paymentAmountBS: number;
  bcvRate: number;
  commissionPercent: number;
  commissionAmountUSD: number;
  commissionAmountBS: number;
  collectionDate: Timestamp | any;
  currency: 'USD' | 'VES';
  status: 'PENDING' | 'PAID';
  liquidatedAt?: Timestamp | any;
}


export interface ChatRoom extends Auditable {
  id: string;
  name?: string; // Solo para grupos
  type: 'direct' | 'group';
  participants: string[];
  participantNames?: string[]; // Desnormalizado para búsqueda
  lastMessage?: string;
  lastMessageAt?: Timestamp | any;
  avatarUrl?: string; // Para grupos
  createdBy: string;
}

export interface ChatMessage extends Auditable {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderAvatarUrl?: string;
  body: string;
  isSystemMessage?: boolean; // Para cuando se une alguien
  readBy: string[]; // Arreglo de UIDs que han leído
  createdAt: Timestamp | any;
}
