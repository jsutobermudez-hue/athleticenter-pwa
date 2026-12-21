'use client';

import React, { useState, useMemo } from 'react';
import { expedienteMessage, paymentReceiptMessage, computeOrderBalanceForWhatsApp } from '@/lib/whatsapp-templates';
import { 
    Dialog, 
    DialogContent, 
    DialogDescription, 
    DialogHeader, 
    DialogTitle,
    DialogFooter 
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useFirestore,
  useMemoFirebase,
  useDoc,
  useCollection
} from '@/firebase';
import { doc, updateDoc, serverTimestamp, query, collection, where, limit } from 'firebase/firestore';
import { useRouter } from 'next/navigation';
import type { User, Order, OrderItemClient, CompanyProfile, FinancialSettings, Customer, Payment, OrderControlSettings, Product } from '@/lib/definitions';
import { formatVenezuelaPhoneE164 } from '@/lib/whatsapp-gateway';
import {
  Loader2,
  Printer,
  Zap,
  Box,
  Check,
  ShieldCheck,
  MapPin,
  Maximize2,
  X,
  Truck,
  ClipboardList,
  Clock,
  Camera,
  QrCode,
  XCircle,
  CheckCircle2,
  MessageSquare,
  FileText,
  DollarSign,
  Send,
  AlertTriangle,
  Package,
  Trash2,
  Pencil,
  Barcode,
  FileCheck
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { generateOrderPDF, generatePickingListPDF, generatePackageLabelsPDF, generatePaymentReceiptPDF } from '@/lib/pdf-generator';
import { statusConfig } from '@/lib/status-config';
import { getOrderCommercialDiscountPercent, roundCurrency } from '@/lib/billing';
import { dispatchUniversalWhatsApp } from '@/lib/whatsapp-universal';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { QRScanner } from '@/components/ui/qr-scanner';
import { Separator } from '@/components/ui/separator';
import { Progress } from '@/components/ui/progress';
import { createAppNotifications } from '@/lib/notifications';
import { OrderTimelineModal } from '@/components/dashboard/OrderTimelineModal';
import { canUserEditOrder, EDITABLE_ORDER_STATUSES } from '@/lib/order-editing';
import { BarcodeLabelPrintModal } from '../inventory/BarcodeLabelPrintModal';
import { DivisasDeliveryNoteModal } from '../reports/DivisasDeliveryNoteModal';

interface OrderDetailsSheetProps {
    order: Order; 
    currentUser: User | undefined;
    customerRif?: string;
    isOpen: boolean; 
    onOpenChange: (open: boolean) => void;
    onActionTrigger: (action: 'edit' | 'status' | 'approve') => void;
    onCancelOrder: () => void;
    onDeleteOrder?: () => void;
    onRequestCancellation: () => void;
    onCertifyStockRestoration: () => void;
    isRestoringStock?: boolean;
    isCanceling: boolean;
    isRequestingCancellation: boolean;
    items: OrderItemClient[];
    isLoadingItems: boolean;
}

const ORDER_STAGES = [
  { id: 'Pendiente', label: 'Emitido', icon: Clock },
  { id: 'Aprobado', label: 'Aprobado', icon: ShieldCheck },
  { id: 'En Preparación', label: 'En Almacén', icon: Package },
  { id: 'Despachado', label: 'En Ruta', icon: Truck },
  { id: 'Entregado', label: 'Entregado', icon: CheckCircle2 }
];

export function OrderDetailsSheet({ 
    order, 
    currentUser, 
    customerRif,
    isOpen, 
    onOpenChange, 
    onActionTrigger,
    onCancelOrder,
    onDeleteOrder,
    onRequestCancellation,
    onCertifyStockRestoration,
    isRestoringStock = false,
    isCanceling,
    isRequestingCancellation,
    items: itemsWithProductData,
    isLoadingItems
}: OrderDetailsSheetProps) {
  const firestore = useFirestore();
  const router = useRouter();
  const { toast } = useToast();
  const [pickingMode, setPickingMode] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isPrintingLabels, setIsPrintingLabels] = useState(false);
  const [isEanLabelsOpen, setIsEanLabelsOpen] = useState(false);
  const [isDivisasNoteOpen, setIsDivisasNoteOpen] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);

  const { orderProductsForLabels, orderQuantitiesMap } = useMemo(() => {
    const prodMap = new Map<string, any>();
    const qtyMap: Record<string, number> = {};
    (itemsWithProductData || []).forEach((it) => {
      const pid = it.product?.id || it.productId || it.product?.sku;
      if (!pid || !it.product) return;
      if (!prodMap.has(pid)) {
        prodMap.set(pid, { ...it.product, id: pid });
      }
      qtyMap[pid] = (qtyMap[pid] || 0) + Math.max(0, Number(it.quantity || 0));
    });
    return {
      orderProductsForLabels: Array.from(prodMap.values()),
      orderQuantitiesMap: qtyMap,
    };
  }, [itemsWithProductData]);
  const [zoomImage, setZoomImage] = useState<string | null>(null);
  const [isTimelineOpen, setIsTimelineOpen] = useState(false);
  const [simulatedMethod, setSimulatedMethod] = useState<'Zelle' | 'Binance Pay / USDT' | 'Efectivo' | 'Pago Móvil'>('Zelle');

  // ESTADO PARA PRÓRROGA DE CRÉDITO
  const [isExtensionDialogOpen, setIsExtensionDialogOpen] = useState(false);
  const [extensionDaysInput, setExtensionDaysInput] = useState(10);
  const [extensionReasonInput, setExtensionReasonInput] = useState('');
  const [isGrantingExtension, setIsGrantingExtension] = useState(false);

  const handleGrantExtension = async () => {
    if (!firestore || !order?.id || !currentUser) return;
    setIsGrantingExtension(true);
    try {
      await updateDoc(doc(firestore, 'orders', order.id), {
        extensionDays: Number(extensionDaysInput),
        extensionReason: extensionReasonInput,
        extensionApprovedBy: currentUser.name || currentUser.email || 'Gerencia',
        updatedAt: serverTimestamp()
      });
      toast({ title: '⏳ ¡Prórroga Otorgada con Éxito!', description: `Se añadieron +${extensionDaysInput} días de crédito autorizado.` });
      setIsExtensionDialogOpen(false);
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error al Otorgar Prórroga', description: e?.message });
    } finally {
      setIsGrantingExtension(false);
    }
  };

  const companyProfileRef = useMemoFirebase(() => (firestore ? doc(firestore, 'companyProfile', 'main') : null), [firestore]);
  const { data: companyProfile } = useDoc<CompanyProfile>(companyProfileRef);

  const settingsRef = useMemoFirebase(() => firestore ? doc(firestore, 'system', 'financials') : null, [firestore]);
  const { data: globalSettings } = useDoc<FinancialSettings>(settingsRef);

  const orderControlsRef = useMemoFirebase(() => firestore ? doc(firestore, 'system', 'orderControls') : null, [firestore]);
  const { data: orderControls } = useDoc<OrderControlSettings>(orderControlsRef);

  const customerRef = useMemoFirebase(() => (firestore && order) ? doc(firestore, 'customers', order.customerId) : null, [firestore, order?.customerId]);
  const { data: customerData } = useDoc<Customer>(customerRef);

  const fallbackCustomerQuery = useMemoFirebase(() => {
    if (!firestore || !order?.customerName) return null;
    return query(collection(firestore, 'customers'), where('razonSocial', '==', order.customerName), limit(1));
  }, [firestore, order?.customerName]);
  const { data: fallbackCustomers } = useCollection<Customer>(fallbackCustomerQuery);
  const fallbackCustomer = fallbackCustomers && fallbackCustomers.length > 0 ? fallbackCustomers[0] : null;

  const paymentsQuery = useMemoFirebase(() => {
    if (!firestore || !order?.id) return null;
    return query(collection(firestore, `orders/${order.id}/payments`), limit(20));
  }, [firestore, order?.id]);
  const { data: orderPayments, isLoading: isLoadingPayments } = useCollection<Payment>(paymentsQuery);

  const finalCustomerRif = order.customerRif || customerData?.rif || fallbackCustomer?.rif || customerRif || '';
  const finalCustomerAddress = customerData?.address || fallbackCustomer?.address || '';

  const paidAmount = order.amountPaid || 0;
  const totalAmount = order.totalAmount || 0;
  const discountPercent = getOrderCommercialDiscountPercent(order);
  const discountAmount = (totalAmount * discountPercent) / 100;
  const netPayableTotal = Math.max(0, totalAmount - discountAmount);
  const isPaidExplicit = order.status === 'Pagado';
  const pendingDebt = isPaidExplicit ? 0 : Math.max(0, netPayableTotal - paidAmount);
  const paymentPct = netPayableTotal > 0 ? Math.min(100, (paidAmount / netPayableTotal) * 100) : (isPaidExplicit ? 100 : 0);

  // CÁLCULO DE ETAPA EN STEPPER
  const currentStageIndex = useMemo(() => {
    switch (order.status) {
      case 'Borrador':
      case 'Pendiente': return 0;
      case 'Aprobado': return 1;
      case 'En Preparación':
      case 'Completado': return 2;
      case 'Despachado': return 3;
      case 'Entregado':
      case 'En Verificación':
      case 'Pagado': return 4;
      default: return 0;
    }
  }, [order.status]);

  const sortedItemsForPicking = useMemo(() => {
    return [...itemsWithProductData].sort((a, b) => {
        const locA = a.product?.warehouseLocation || 'Z-ZZZ';
        const locB = b.product?.warehouseLocation || 'Z-ZZZ';
        return locA.localeCompare(locB);
    });
  }, [itemsWithProductData]);

  const handleTogglePicked = async (item: OrderItemClient) => {
    if (!firestore || !item.id) return;
    const itemRef = doc(firestore, `orders/${order.id}/orderItems`, item.id);
    await updateDoc(itemRef, { picked: !item.picked });
  };

  const handleQRScan = async (sku: string) => {
      const itemToPick = itemsWithProductData.find(i => i.product?.sku === sku && !i.picked);
      if (itemToPick) {
          await handleTogglePicked(itemToPick);
          toast({ title: "Confirmado vía QR", description: `Artículo ${sku} marcado como recolectado.` });
      } else {
          toast({ variant: 'destructive', title: "Error de Escaneo", description: "El SKU no pertenece a este pedido o ya fue recolectado." });
      }
  };

  const [pickingFilter, setPickingFilter] = useState<'all' | 'pending' | 'completed'>('all');

  const pickedCount = useMemo(() => itemsWithProductData.filter(i => i.picked).length, [itemsWithProductData]);
  const totalItems = itemsWithProductData.length;

  const pickedUnitsCount = useMemo(() => itemsWithProductData.filter(i => i.picked).reduce((s, i) => s + (i.quantity || 0), 0), [itemsWithProductData]);
  const totalUnitsCount = useMemo(() => itemsWithProductData.reduce((s, i) => s + (i.quantity || 0), 0), [itemsWithProductData]);

  const filteredItemsForPicking = useMemo(() => {
    if (pickingFilter === 'pending') return sortedItemsForPicking.filter(i => !i.picked);
    if (pickingFilter === 'completed') return sortedItemsForPicking.filter(i => i.picked);
    return sortedItemsForPicking;
  }, [sortedItemsForPicking, pickingFilter]);
  const pickingPercentage = totalItems > 0 ? (pickedCount / totalItems) * 100 : 0;
  const isFullyPicked = totalItems > 0 && pickedCount === totalItems;

  const handleCompletePicking = async () => {
    if (!firestore || !currentUser || !isFullyPicked) return;
    setIsCompleting(true);
    try {
        const orderRef = doc(firestore, 'orders', order.id);
        await updateDoc(orderRef, { 
            status: 'Completado',
            updatedAt: serverTimestamp(),
            updatedBy: currentUser.id
        });

        await createAppNotifications(firestore, {
            category: 'Despacho',
            title: `Picking Certificado #${order.id.substring(0, 6)}`,
            message: `El operario ${currentUser.name} ha culminado la recolección. Listo para embalaje y salida.`,
            link: `/dashboard/dispatch?orderId=${order.id}`,
            initiatorId: currentUser.id,
            roles: ['admin', 'gerencia', 'deposito'],
        });

        toast({ title: "Picking Finalizado", description: "Pedido completado exitosamente." });

        try {
            const { logActivity } = await import('@/lib/audit');
            await logActivity(firestore, {
                userId: currentUser.id,
                userName: currentUser.name || 'Operario',
                userRole: currentUser.role,
                action: 'UPDATE_ORDER_STATUS',
                resource: 'orders',
                module: 'orders',
                resourceId: order.id,
                severity: 'info',
                details: `El operario ${currentUser.name} completó el picking y empaque del pedido #${order.id.substring(0, 8)}. Estado: Completado.`,
                previousState: { status: order.status },
                newState: { status: 'Completado' }
            });
        } catch (auditErr) {
            console.warn("[Audit] Error al registrar auditoría de orden:", auditErr);
        }

        setPickingMode(false);
    } catch (e) {
        toast({ variant: 'destructive', title: 'Error de Red', description: 'No se pudo sincronizar el cierre de picking.' });
    } finally {
        setIsCompleting(false);
    }
  };

  const [isApplyingPromo, setIsApplyingPromo] = useState(false);

  const handleApplySpartanPromo = async () => {
    if (!firestore || !order?.id) return;
    if (!window.confirm(`🔥 ¿Deseas conciliar y aplicar la tarifa de OFERTA SPARTAN ($14.00/u) a todos los balones de este pedido? El total se actualizará a $210.00 USD.`)) return;
    
    setIsApplyingPromo(true);
    try {
        const { getDocs, writeBatch } = await import('firebase/firestore');
        const itemsSnap = await getDocs(collection(firestore, `orders/${order.id}/orderItems`));
        const batch = writeBatch(firestore);
        
        let newTotal = 0;
        itemsSnap.docs.forEach(docSnap => {
            const data = docSnap.data();
            const qty = Number(data.quantity || 1);
            const promoPrice = 14.00;
            batch.update(docSnap.ref, { unitPrice: promoPrice });
            newTotal += (qty * promoPrice);
        });

        const orderRef = doc(firestore, 'orders', order.id);
        batch.update(orderRef, { 
            totalAmount: newTotal,
            appliedDiscountPercent: 0,
            isNetPrice: true,
            incentivesApplied: true,
            promoName: 'Oferta Spartan $14',
            updatedAt: serverTimestamp()
        });

        await batch.commit();
        toast({ 
            title: "🔥 Oferta Spartan Aplicada ($14.00/u)", 
            description: `Se actualizaron los precios del pedido. Nuevo Total Neto: $${newTotal.toFixed(2)} USD.` 
        });
    } catch (e: any) {
        console.error("Error applying promo:", e);
        toast({ variant: 'destructive', title: "Error al aplicar oferta", description: e.message || "No se pudo actualizar los precios." });
    } finally {
        setIsApplyingPromo(false);
    }
  };

  const handleShareWhatsApp = () => {
    const cleanPhone = formatVenezuelaPhoneE164(customerData?.phone || fallbackCustomer?.phone || order.customerPhone || '');
    const waBalance = computeOrderBalanceForWhatsApp(order);
    
    const itemsSummary = itemsWithProductData
      .slice(0, 5)
      .map(i => `• ${i.product.name} ${i.size ? `[Talla ${i.size}]` : ''} x${i.quantity} ($${(i.unitPrice * i.quantity).toFixed(2)})`)
      .join('\n');
    
    const text = expedienteMessage({
      orderId: order.id,
      customerName: order.customerName,
      rif: finalCustomerRif,
      status: order.status,
      trackingNumber: order.trackingNumber,
      total: totalAmount,
      pendingDebt: waBalance.pendingListUSD,
      pendingDivisas: waBalance.pendingDivisasUSD,
      paidAmount: waBalance.paidUSD,
      isPaid: waBalance.isPaid,
      itemsSummary,
      extraItems: itemsWithProductData.length > 5 ? itemsWithProductData.length - 5 : 0,
    });

    dispatchUniversalWhatsApp({
      phone: cleanPhone,
      message: text,
      orderId: order.id,
      module: 'orders'
    });
  };

  const handleGoToBilling = () => {
    onOpenChange(false);
    setTimeout(() => {
      router.push(`/dashboard/billing?orderId=${order.id}`);
    }, 100);
  };

  const handleExportNote = async () => {
    if (isLoadingItems || itemsWithProductData.length === 0) {
        toast({ variant: 'destructive', title: 'Datos no listos' });
        return;
    }
    
    setIsExporting(true);
    try {
        await generateOrderPDF({ 
            customerName: order.customerName, 
            customerRif: finalCustomerRif,
            customerAddress: finalCustomerAddress,
            orderItems: itemsWithProductData, 
            salespersonName: order.salespersonName, 
            orderId: order.id, 
            createdAt: order.orderDate, 
            companyProfile: companyProfile || undefined,
            documentType: 'entrega',
            globalSettings: globalSettings || undefined,
            bcvRate: (order as any)?.receptionBcvRate || globalSettings?.bcvRate || 65.50,
            order: order
        });
        toast({ title: "Nota Generada con Éxito" });
    } catch (e) {
        toast({ variant: 'destructive', title: 'Fallo al Exportar' });
    } finally {
        setIsExporting(false);
    }
  };

  const handlePrintLabels = async () => {
    if (isLoadingItems || itemsWithProductData.length === 0) return;
    setIsPrintingLabels(true);
    try {
        await generatePackageLabelsPDF(order, itemsWithProductData, companyProfile || undefined, finalCustomerAddress);
        toast({ title: "Etiquetas Generadas" });
    } catch (e) {
        toast({ variant: 'destructive', title: 'Error de Impresión' });
    } finally {
        setIsPrintingLabels(false);
    }
  };

  const isStaff = currentUser && ['admin', 'superadmin', 'gerencia', 'ventas', 'deposito'].includes(currentUser.role);
  const isAdmin = currentUser && ['admin', 'superadmin', 'gerencia'].includes(currentUser.role);
  const isClient = currentUser?.role === 'cliente';
  
  const canCancelDirectly = isAdmin || (isStaff && order.status === 'Pendiente');
  const canRequestCancellation = isClient && order.status !== 'Despachado' && order.status !== 'Pagado' && order.status !== 'Cancelado';
  
  const isCancellationPending = order.cancellationRequested === true && order.status !== 'Cancelado';
  const editPermission = canUserEditOrder({ user: currentUser, order, controls: orderControls });
  const canShowDisabledEditHint = Boolean(
    isAdmin &&
    !orderControls?.allowOrderEditing &&
    EDITABLE_ORDER_STATUSES.includes(order.status) &&
    !isCancellationPending
  );
  const formattedLastEditedAt = (() => {
    const raw = order.lastEditedAt;
    if (!raw) return null;
    const d = typeof raw.toDate === 'function' ? raw.toDate() : new Date(raw);
    if (isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat('es-VE', { dateStyle: 'short', timeStyle: 'short' }).format(d);
  })();

  return (
    <>
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[98vw] w-[98vw] p-0 flex flex-col h-[94dvh] max-h-[94dvh] border-none rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden z-[100]">
        
        {/* HEADER DE EXPEDIENTE */}
        <DialogHeader className="p-5 sm:p-6 pb-3 bg-slate-900 text-white shrink-0 relative">
          <div className="flex justify-between items-start">
            <div className="space-y-1 text-left flex-1 min-w-0 pr-8">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <DialogTitle className="text-xl sm:text-2xl font-black uppercase tracking-tighter text-white leading-none truncate">EXPEDIENTE #{order.id.substring(0,8)}</DialogTitle>
                  {finalCustomerRif && (
                    <Badge variant="outline" className="font-mono text-[9px] font-bold uppercase px-2 h-5 bg-white/10 border-white/20 text-slate-300">
                      RIF: {finalCustomerRif}
                    </Badge>
                  )}
                </div>
                <DialogDescription className="font-black text-[10px] sm:text-[12px] uppercase tracking-[0.2em] text-primary-foreground/90 truncate mt-0.5">{order.customerName}</DialogDescription>
            </div>
            <div className="flex items-center gap-2.5 shrink-0 mr-8">
                <Button 
                  variant="outline" 
                  size="sm" 
                  onClick={() => setIsTimelineOpen(true)}
                  className="bg-white/10 hover:bg-white/20 text-white border-white/20 font-black text-[9px] uppercase px-3 h-7 rounded-xl flex items-center gap-1.5 shadow-sm"
                >
                  <Clock className="h-3.5 w-3.5 text-emerald-400" /> 📜 HISTORIAL & TRAZA 360°
                </Button>
                <Badge className={cn(statusConfig[order.status]?.color, "font-black uppercase text-[10px] sm:text-[11px] px-3.5 h-7 border-none shadow-md")}>{order.status}</Badge>
                {isCancellationPending && <Badge variant="destructive" className="animate-pulse text-[8px] font-black uppercase h-5 px-2">Anulación Pendiente</Badge>}
            </div>
          </div>

          {/* LÍNEA DE TIEMPO STEPPER EN CABECERA */}
          {order.status !== 'Cancelado' && (
            <div className="mt-4 pt-3 border-t border-white/10">
              <div className="grid grid-cols-5 gap-1 sm:gap-2">
                {ORDER_STAGES.map((stage, idx) => {
                  const isPassed = idx <= currentStageIndex;
                  const isCurrent = idx === currentStageIndex;
                  const StageIcon = stage.icon;

                  return (
                    <div key={stage.id} className="flex flex-col items-center gap-1 text-center">
                      <div className={cn(
                        "h-7 w-7 sm:h-8 sm:w-8 rounded-xl flex items-center justify-center transition-all shadow-sm",
                        isCurrent ? "bg-primary text-white ring-4 ring-primary/30 scale-105" :
                        isPassed ? "bg-emerald-500 text-white" : "bg-white/10 text-slate-400"
                      )}>
                        <StageIcon className="h-3.5 w-3.5" />
                      </div>
                      <span className={cn(
                        "text-[7px] sm:text-[8px] font-black uppercase tracking-wider truncate max-w-full",
                        isCurrent ? "text-primary font-extrabold" : isPassed ? "text-white" : "text-slate-400"
                      )}>
                        {stage.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <button onClick={() => onOpenChange(false)} className="absolute top-5 right-5 text-white/50 hover:text-white transition-colors">
            <X className="h-6 w-6" />
          </button>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto overflow-x-hidden bg-slate-50/50 min-h-0">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-0 min-h-full">
                {/* COLUMNA IZQUIERDA: CONTENIDO Y PICKING (7 COLS) */}
                <div className="lg:col-span-7 p-5 sm:p-7 space-y-6 bg-white border-r border-slate-100">
                    {(order.dispatchImageUrl || order.deliveryImageUrl) && (
                        <div className="space-y-3">
                            <h3 className="text-[10px] font-black uppercase tracking-[0.4em] text-slate-400 flex items-center gap-2 px-1">
                                <Camera className="h-4 w-4 text-primary" /> CUSTODIA DIGITAL
                            </h3>
                            <div className="grid grid-cols-2 gap-4">
                                {order.dispatchImageUrl && (
                                    <div 
                                        className="relative aspect-video rounded-2xl overflow-hidden bg-slate-100 border border-slate-200 cursor-zoom-in group shadow-md"
                                        onClick={() => setZoomImage(order.dispatchImageUrl!)}
                                    >
                                        <img src={order.dispatchImageUrl} alt="Salida" className="object-cover w-full h-full transition-transform duration-700 group-hover:scale-110" />
                                        <div className="absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                            <Maximize2 className="text-white h-6 w-6" />
                                        </div>
                                        <Badge className="absolute top-2 left-2 bg-slate-900 text-white border-none text-[8px] font-black uppercase px-2 h-5">SALIDA CERTIFICADA</Badge>
                                    </div>
                                )}
                                {order.deliveryImageUrl && (
                                    <div 
                                        className="relative aspect-video rounded-2xl overflow-hidden bg-slate-100 border border-slate-200 cursor-zoom-in group shadow-md"
                                        onClick={() => setZoomImage(order.deliveryImageUrl!)}
                                    >
                                        <img src={order.deliveryImageUrl} alt="Recepción" className="object-cover w-full h-full transition-transform duration-700 group-hover:scale-110" />
                                        <div className="absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                            <Maximize2 className="text-white h-6 w-6" />
                                        </div>
                                        <Badge className="absolute top-2 left-2 bg-emerald-600 text-white border-none text-[8px] font-black uppercase px-2 h-5">RECEPCIÓN CLIENTE</Badge>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {(order.lastEditedByName || (order.editCount && order.editCount > 0)) && (
                        <div className="p-4 rounded-2xl bg-amber-50/80 border border-amber-200 flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1 min-w-0 flex-1">
                                <p className="text-[9px] font-black uppercase tracking-widest text-amber-800 flex items-center gap-1.5">
                                    <Pencil className="h-3.5 w-3.5 text-amber-600" />
                                    Última edición por {order.lastEditedByName || 'Administrador'} ({order.lastEditedByRole || 'Admin'})
                                </p>
                                {order.lastEditReason && (
                                    <p className="text-[11px] font-bold text-slate-700 leading-snug">
                                        Motivo: &quot;{order.lastEditReason}&quot;
                                    </p>
                                )}
                            </div>
                            <div className="text-right shrink-0 space-y-0.5">
                                <Badge variant="outline" className="text-[8px] font-black uppercase border-amber-300 bg-white text-amber-800">
                                    Editado {order.editCount || 1} {(order.editCount || 1) === 1 ? 'vez' : 'veces'}
                                </Badge>
                                {formattedLastEditedAt && (
                                    <p className="text-[9px] font-mono font-bold text-amber-700">{formattedLastEditedAt}</p>
                                )}
                            </div>
                        </div>
                    )}

                    <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                            <div>
                                <h3 className="text-[10px] font-black uppercase tracking-[0.4em] text-slate-400 flex items-center gap-2">
                                    <Box className="h-4 w-4 text-primary" /> MANIFIESTO DE CARGA & PICKING DIGITAL
                                </h3>
                                <p className="text-[10px] font-black text-slate-700 uppercase mt-0.5">
                                    Recolectado: <strong className="text-emerald-600">{pickedCount} / {totalItems} ítems</strong> ({pickedUnitsCount} / {totalUnitsCount} piezas)
                                </p>
                            </div>

                            {/* FILTROS RÁPIDOS DE PICKING */}
                            <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 shadow-inner">
                                <button
                                    type="button"
                                    onClick={() => setPickingFilter('all')}
                                    className={cn(
                                        "px-2.5 py-1 rounded-lg text-[9px] font-black uppercase transition-all",
                                        pickingFilter === 'all' ? "bg-slate-900 text-white shadow-sm scale-105" : "text-slate-500 hover:text-slate-900"
                                    )}
                                >
                                    Todos ({totalItems})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPickingFilter('pending')}
                                    className={cn(
                                        "px-2.5 py-1 rounded-lg text-[9px] font-black uppercase transition-all flex items-center gap-1",
                                        pickingFilter === 'pending' ? "bg-amber-500 text-white shadow-sm scale-105" : "text-amber-700 hover:bg-amber-100"
                                    )}
                                >
                                    ⏳ Pendientes ({totalItems - pickedCount})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPickingFilter('completed')}
                                    className={cn(
                                        "px-2.5 py-1 rounded-lg text-[9px] font-black uppercase transition-all flex items-center gap-1",
                                        pickingFilter === 'completed' ? "bg-emerald-600 text-white shadow-sm scale-105" : "text-emerald-700 hover:bg-emerald-100"
                                    )}
                                >
                                    ✅ Listos ({pickedCount})
                                </button>
                            </div>
                        </div>

                        {/* BARRA VISUAL DE PROGRESO DE ALMACÉN EN TIEMPO REAL */}
                        <div className="p-3 bg-slate-900 text-white rounded-2xl shadow-md space-y-1.5 border border-slate-800">
                            <div className="flex justify-between items-center text-[9px] font-black uppercase">
                                <span className="text-slate-300 tracking-wider flex items-center gap-1.5">
                                    <ClipboardList className="h-3.5 w-3.5 text-emerald-400" /> AVANCE EN ESTANTERÍA Y ALMACÉN
                                </span>
                                <span className={cn(isFullyPicked ? "text-emerald-400 font-extrabold animate-pulse" : "text-slate-300")}>
                                    {isFullyPicked ? '🎉 100% RECOLECTADO & COMPROBADO' : `${pickingPercentage.toFixed(0)}% COMPLETADO`}
                                </span>
                            </div>
                            <Progress value={pickingPercentage} className="h-2 bg-white/10" />
                        </div>

                        <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm bg-white">
                            <div className="divide-y divide-slate-100">
                                {isLoadingItems ? (
                                    Array.from({ length: 3 }).map((_, i) => <div key={i} className="p-6"><Skeleton className="h-10 w-full rounded-xl" /></div>)
                                ) : filteredItemsForPicking.length === 0 ? (
                                    <div className="p-8 text-center space-y-2 bg-slate-50/50">
                                        <CheckCircle2 className="h-8 w-8 text-emerald-500 mx-auto" />
                                        <p className="text-xs font-black uppercase text-slate-700">No hay productos en esta vista</p>
                                        <p className="text-[9px] text-slate-400 uppercase font-bold">Cambia el filtro de picking para explorar los demás ítems</p>
                                    </div>
                                ) : filteredItemsForPicking.map((item) => {
                                    const catalogPrice = item.product?.price && item.product.price > 0 ? item.product.price : (item.unitPrice || 0);
                                    const rawItemPrice = item.unitPrice || catalogPrice;
                                    const isExplicitNetOrder = (order as any).incentivesApplied === true || (order as any).isNetPrice === true || !!(order as any).promoName;
                                    const isAlreadyDiscounted = catalogPrice > 0 && rawItemPrice < (catalogPrice * 0.95);
                                    const isNetOrPromo = isExplicitNetOrder || isAlreadyDiscounted;

                                    const effectiveDiscountPct = isNetOrPromo 
                                      ? 0 
                                      : ((order as any).bcvDiscountSnapshot !== undefined 
                                          ? (order as any).bcvDiscountSnapshot 
                                          : (globalSettings?.defaultBcvDiscount ?? 25));

                                    const unitBcvPrice = isExplicitNetOrder ? rawItemPrice : (isAlreadyDiscounted ? catalogPrice : rawItemPrice);
                                    const unitCashPrice = isNetOrPromo 
                                      ? rawItemPrice 
                                      : roundCurrency(unitBcvPrice * (1 - effectiveDiscountPct / 100));

                                    const itemBcvSubtotal = roundCurrency(item.quantity * unitBcvPrice);
                                    const itemCashSubtotal = roundCurrency(item.quantity * unitCashPrice);

                                    return (
                                        <div key={item.id} className={cn("p-4 sm:p-5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-4 transition-all", item.picked ? "bg-emerald-50/50 border-l-4 border-l-emerald-500" : "hover:bg-slate-50/50")}>
                                            <div className="flex items-center gap-3.5 min-w-0 flex-1">
                                                <div className="relative h-14 w-14 shrink-0 rounded-xl overflow-hidden bg-slate-50 border border-slate-200 shadow-inner">
                                                    <Avatar className="h-full w-full rounded-none">
                                                        <AvatarImage src={item.product?.imageUrl} className="object-cover" />
                                                        <AvatarFallback className="rounded-none bg-slate-100">
                                                            <Box className="h-6 w-6 text-slate-300" />
                                                        </AvatarFallback>
                                                    </Avatar>
                                                </div>

                                                <div className="space-y-1 min-w-0 flex-1">
                                                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                                        <Badge variant="outline" className="bg-primary/5 text-primary border-primary/20 text-[8px] font-black h-4 uppercase px-1.5 shrink-0">
                                                            Ubicación: {item.product?.warehouseLocation || 'S/U'}
                                                        </Badge>

                                                        {item.picked ? (
                                                            <Badge className="bg-emerald-600 text-white text-[8px] font-black uppercase px-2 h-4 border-none shadow-sm flex items-center gap-1">
                                                                <Check className="h-3 w-3" /> RECOLECTADO
                                                            </Badge>
                                                        ) : (
                                                            <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300 text-[8px] font-black uppercase px-2 h-4 flex items-center gap-1">
                                                                ⏳ PENDIENTE EN ESTANTE
                                                            </Badge>
                                                        )}
                                                        
                                                        <p className="text-xs sm:text-sm font-black uppercase truncate text-slate-900 leading-tight w-full sm:w-auto">{item.product?.name || '---'}</p>
                                                    </div>
                                                    
                                                    <div className="flex items-center gap-2 flex-wrap text-[9px]">
                                                        <span className="font-mono font-bold text-slate-400 uppercase tracking-tighter bg-slate-100 px-1.5 py-0.5 rounded">{item.product?.sku}</span>
                                                        <span className="font-black text-slate-700 uppercase bg-primary/10 text-primary px-2 py-0.5 rounded-md">CANT: {item.quantity} UNID</span>
                                                        <span className="font-bold text-slate-500 uppercase">Val. Unit: <strong className="text-slate-900">${unitBcvPrice.toFixed(2)}/u (BCV)</strong></span>
                                                        {!isNetOrPromo && (
                                                            <span className="font-bold text-emerald-600 uppercase">/ <strong className="text-emerald-700">${unitCashPrice.toFixed(2)}/u (Cash -{effectiveDiscountPct}%)</strong></span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="shrink-0 flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-100">
                                                <div className="text-left sm:text-right space-y-0.5">
                                                    <p className="font-black text-base sm:text-lg text-slate-900 tracking-tighter">${itemBcvSubtotal.toFixed(2)} USD</p>
                                                    {!isNetOrPromo && (
                                                        <p className="text-[9px] font-black text-emerald-600 uppercase tracking-tight">
                                                            Neto Cash: ${itemCashSubtotal.toFixed(2)}
                                                        </p>
                                                    )}
                                                </div>

                                                {/* BOTÓN DIGITAL TÁCTIL DE VERIFICACIÓN 1-TAP */}
                                                <Button 
                                                    type="button"
                                                    variant={item.picked ? "default" : "outline"} 
                                                    size="sm" 
                                                    className={cn(
                                                        "h-9 px-3 rounded-xl font-black text-[9px] uppercase tracking-wider shadow-sm transition-all active:scale-95 flex items-center gap-1.5",
                                                        item.picked ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-200" : "border-slate-300 hover:border-emerald-500 hover:bg-emerald-50 text-slate-700 hover:text-emerald-700"
                                                    )}
                                                    onClick={() => handleTogglePicked(item)}
                                                >
                                                    {item.picked ? (
                                                        <>
                                                            <Check className="h-4 w-4 text-white" />
                                                            <span>Listo</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Box className="h-3.5 w-3.5 text-primary" />
                                                            <span>Marcar Carga</span>
                                                        </>
                                                    )}
                                                </Button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* BARRA CONSOLIDADA RESUMEN DE UNIDADES Y SUBTOTALES AL PIE */}
                            {(() => {
                                const totalUnits = itemsWithProductData.reduce((sum, item) => sum + (item.quantity || 0), 0);
                                const isExplicitNetOrder = (order as any).incentivesApplied === true || (order as any).isNetPrice === true || !!(order as any).promoName;
                                const totalBcvManifesto = roundCurrency(itemsWithProductData.reduce((sum, item) => {
                                  const catP = item.product?.price && item.product.price > 0 ? item.product.price : (item.unitPrice || 0);
                                  const rawP = item.unitPrice || catP;
                                  const isDisc = catP > 0 && rawP < (catP * 0.95);
                                  const effPrice = isExplicitNetOrder ? rawP : (isDisc ? catP : rawP);
                                  return sum + ((item.quantity || 0) * effPrice);
                                }, 0));

                                const totalCashManifesto = roundCurrency(itemsWithProductData.reduce((sum, item) => {
                                  const catP = item.product?.price && item.product.price > 0 ? item.product.price : (item.unitPrice || 0);
                                  const rawP = item.unitPrice || catP;
                                  const isDisc = catP > 0 && rawP < (catP * 0.95);
                                  const isNet = (order as any).incentivesApplied === true || (order as any).isNetPrice === true || !!(order as any).promoName || isDisc;
                                  const effDisc = isNet ? 0 : ((order as any).bcvDiscountSnapshot ?? 25);
                                  const cashP = isNet ? rawP : roundCurrency(rawP * (1 - effDisc / 100));
                                  return sum + ((item.quantity || 0) * cashP);
                                }, 0));

                                const hasAnyDiscounted = itemsWithProductData.some(item => {
                                  const catP = item.product?.price && item.product.price > 0 ? item.product.price : (item.unitPrice || 0);
                                  return catP > 0 && item.unitPrice < (catP * 0.95);
                                });
                                const isNetOrPromo = (order as any).incentivesApplied === true || (order as any).isNetPrice === true || !!(order as any).promoName || hasAnyDiscounted;
                                const effectiveDiscountPct = isNetOrPromo ? 0 : ((order as any).bcvDiscountSnapshot ?? 25);

                                return (
                                    <div className="p-3.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 border-t border-slate-800">
                                        <div className="flex items-center gap-2">
                                            <Box className="h-4 w-4 text-emerald-400" />
                                            <span className="text-[10px] font-black uppercase tracking-widest text-slate-300">
                                                Carga Total: <strong className="text-white font-extrabold">{totalUnits} PIEZAS / UNIDADES</strong>
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-4 text-right">
                                            <div className="flex flex-col">
                                                <span className="text-[8px] font-black uppercase text-slate-400">Total Lista BCV</span>
                                                <span className="text-xs font-black text-white font-mono">${totalBcvManifesto.toFixed(2)} USD</span>
                                            </div>
                                            {!isNetOrPromo ? (
                                                <div className="flex flex-col">
                                                    <span className="text-[8px] font-black uppercase text-emerald-400">Total Neto Cash (-{effectiveDiscountPct}%)</span>
                                                    <span className="text-xs font-black text-emerald-400 font-mono">${totalCashManifesto.toFixed(2)} USD</span>
                                                </div>
                                            ) : (
                                                <div className="flex flex-col items-end">
                                                    <span className="text-[8px] font-black uppercase text-amber-300 bg-amber-500/20 px-2 py-0.5 rounded border border-amber-400/30">
                                                        🏷️ PRECIO NETO FIJO REGISTRADO AL EMITIR
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })()}
                        </div>
                    </div>

                    {/* BOTÓN Y DIÁLOGO DE PRÓRROGA AUTORIZADA POR GERENCIA */}
                    {isAdmin && pendingDebt > 0.05 && (
                        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
                            <div className="flex items-center justify-between">
                                <div>
                                    <p className="text-[9px] font-black uppercase text-amber-800 tracking-wider">⏳ Crédito Autorizado por Gerencia</p>
                                    <p className="text-[10px] font-bold text-amber-700">
                                        {order.extensionDays ? `Prórroga activa: +${order.extensionDays} Días extra (${order.extensionApprovedBy || 'Gerencia'})` : 'Sin prórroga concedida'}
                                    </p>
                                </div>
                                <Button
                                    type="button"
                                    onClick={() => setIsExtensionDialogOpen(true)}
                                    className="h-8 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-[9px] uppercase tracking-wider shadow-sm"
                                >
                                    <Clock className="h-3 w-3 mr-1" /> {order.extensionDays ? 'Modificar Prórroga' : 'Otorgar Prórroga'}
                                </Button>
                            </div>
                        </div>
                    )}
                </div>

                {/* COLUMNA DERECHA: AUDITORÍA FINANCIERA Y ACCIONES ORGANIZADAS (5 COLS) */}
                <div className="lg:col-span-5 bg-slate-50 p-5 sm:p-7 space-y-6">
                    {/* ACCIONES PRINCIPALES DE OPERACIÓN */}
                    {(isAdmin || isStaff) && (
                      <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-3">
                          <p className="text-[9px] font-black uppercase tracking-[0.2em] text-slate-400">Acciones de Operación</p>
                          <div className="space-y-2">
                              {(order.status === 'Pendiente' || order.status === 'Borrador') && isAdmin && (
                                  <Button 
                                      onClick={() => onActionTrigger('approve')} 
                                      className="w-full h-11 bg-emerald-600 hover:bg-emerald-500 text-white font-black uppercase text-[10px] tracking-[0.2em] shadow-lg rounded-xl transition-all"
                                  >
                                      <ShieldCheck className="mr-2 h-5 w-5" /> APROBAR PEDIDO
                                  </Button>
                              )}

                              {['Aprobado', 'En Preparación'].includes(order.status) && isStaff && (
                                  <div className="flex items-center justify-between p-3 rounded-xl bg-slate-900 text-white">
                                      <div className="flex items-center gap-2">
                                          <ClipboardList className="h-4 w-4 text-primary" />
                                          <span className="text-[10px] font-black uppercase">MODO PICKING</span>
                                      </div>
                                      <Switch checked={pickingMode} onCheckedChange={setPickingMode} />
                                  </div>
                              )}

                              {isAdmin && (
                                  <Button
                                      onClick={handleApplySpartanPromo}
                                      disabled={isApplyingPromo}
                                      variant="outline"
                                      className="w-full h-10 border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-black uppercase text-[9px] tracking-widest rounded-xl shadow-sm"
                                  >
                                      {isApplyingPromo ? <Loader2 className="h-4 w-4 animate-spin mr-1.5 text-amber-600" /> : <Zap className="h-4 w-4 text-amber-600 mr-1.5" />}
                                      🔥 APLICAR OFERTA SPARTAN ($14.00/U)
                                  </Button>
                              )}
                          </div>
                      </div>
                    )}

                    {/* MODO PICKING AVANCE */}
                    {pickingMode && (
                        <div className="p-4 bg-slate-900 text-white rounded-2xl shadow-lg space-y-3">
                            <div className="flex justify-between items-center">
                                <p className="text-[10px] font-black uppercase text-primary tracking-widest">Avance Recolección</p>
                                <p className="text-lg font-black tracking-tighter text-white">{pickedCount} <span className="text-xs text-slate-400">/ {totalItems}</span></p>
                            </div>
                            <Progress value={pickingPercentage} className="h-2 bg-white/10" />
                            <div className="grid grid-cols-2 gap-2 pt-1">
                                <Button 
                                    className="bg-white/10 hover:bg-white/20 text-white h-9 rounded-xl font-black uppercase text-[9px]"
                                    onClick={() => setShowScanner(true)}
                                >
                                    <QrCode className="mr-1.5 h-3.5 w-3.5" /> Escanear QR
                                </Button>
                                <Button 
                                    variant="outline"
                                    className="border-white/20 bg-transparent text-white hover:bg-white/10 h-9 rounded-xl font-black uppercase text-[9px]"
                                    onClick={() => generatePickingListPDF({ orderId: order.id, customerName: order.customerName, orderItems: sortedItemsForPicking, companyProfile: companyProfile || undefined })}
                                >
                                    <MapPin className="mr-1.5 h-3.5 w-3.5 text-primary" /> Picking PDF
                                </Button>
                            </div>
                            {isFullyPicked && (
                                <Button 
                                    onClick={handleCompletePicking} 
                                    disabled={isCompleting}
                                    className="w-full h-10 bg-emerald-500 hover:bg-emerald-600 text-white font-black uppercase text-[10px] tracking-[0.2em] rounded-xl shadow-xl animate-pulse"
                                >
                                    {isCompleting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle2 className="h-4 w-4 mr-2" />} FINALIZAR PICKING
                                </Button>
                            )}
                        </div>
                    )}

                    {/* SIMULADOR DE PAGO INTERACTIVO Y AUDITORÍA FINANCIERA (CUÁNTO, CÓMO Y POR QUÉ) */}
                    {pendingDebt <= 0.05 ? (
                        <div className="p-5 rounded-2xl bg-emerald-950 text-white border border-emerald-500/30 shadow-xl space-y-4">
                            <div className="flex items-center justify-between border-b border-emerald-800/60 pb-3">
                                <div className="flex items-center gap-2">
                                    <ShieldCheck className="h-5 w-5 text-emerald-400" />
                                    <div>
                                        <h4 className="text-xs font-black uppercase text-white">Factura 100% Solvente</h4>
                                        <p className="text-[9px] font-mono text-emerald-300">Expediente totalmente liquidado</p>
                                    </div>
                                </div>
                                <Badge className="bg-emerald-500 text-slate-950 font-black text-[9px] uppercase px-2.5 py-0.5">
                                    PAGADO & VERIFICADO
                                </Badge>
                            </div>

                            {/* 💰 CUÁNTO SE PAGÓ */}
                            <div className="p-3.5 rounded-xl bg-slate-900/80 border border-emerald-500/20 space-y-1">
                                <p className="text-[9px] font-black uppercase text-emerald-400 tracking-wider">💰 CUÁNTO SE PAGÓ</p>
                                <p className="text-xl font-black text-white tracking-tight">
                                    ${(paidAmount > 0 ? paidAmount : netPayableTotal).toFixed(2)} USD
                                </p>
                                <p className="text-[9px] font-bold text-slate-300">
                                    Equivalente Oficial: <strong>Bs. {(((paidAmount > 0 ? paidAmount : netPayableTotal)) * (globalSettings?.bcvRate || 65.50)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> (Tasa BCV: Bs. {(globalSettings?.bcvRate || 65.50).toFixed(2)})
                                </p>
                            </div>

                            {/* 💳 CÓMO SE PAGÓ */}
                            <div className="p-3.5 rounded-xl bg-slate-900/80 border border-emerald-500/20 space-y-1.5">
                                <p className="text-[9px] font-black uppercase text-emerald-400 tracking-wider">💳 CÓMO SE PAGÓ</p>
                                {orderPayments && orderPayments.length > 0 ? (
                                    <div className="space-y-1.5">
                                        {orderPayments.map((p, i) => (
                                            <div key={i} className="flex justify-between items-center text-xs font-bold text-slate-200">
                                                <span>• {p.method} {p.referenceNumber ? `(Ref: ${p.referenceNumber})` : ''}</span>
                                                <span className="font-mono text-emerald-300">${p.amount?.toFixed(2)}</span>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <p className="text-xs font-bold text-slate-200">
                                        • {(order as any).paymentMethod || 'Efectivo / Zelle / Binance'} (Pago Directo Certificado)
                                    </p>
                                )}
                            </div>

                            {/* 📊 POR QUÉ (JUSTIFICACIÓN FINANCIERA DE TESORERÍA) */}
                            <div className="p-3.5 rounded-xl bg-emerald-900/30 border border-emerald-600/30 space-y-1">
                                <p className="text-[9px] font-black uppercase text-emerald-300 tracking-wider">📊 POR QUÉ (JUSTIFICACIÓN DE COBRO)</p>
                                <p className="text-[10px] font-medium leading-relaxed text-slate-200">
                                    {discountPercent > 0 
                                        ? `Factura liquidada con Incentivo Comercial de Tesorería (-${discountPercent}% por pago en divisas). El cliente obtuvo un ahorro directo de -$${discountAmount.toFixed(2)} USD sobre el Subtotal Bruto de lista BCV ($${totalAmount.toFixed(2)} USD).`
                                        : `Factura liquidada al 100% a tasa oficial BCV (Bs. ${(globalSettings?.bcvRate || 65.50).toFixed(2)}) sobre el monto nominal bruto ($${totalAmount.toFixed(2)} USD).`
                                    }
                                </p>
                            </div>
                        </div>
                    ) : (
                        <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-md space-y-4">
                            <div className="flex justify-between items-center pb-2 border-b border-slate-100">
                                <div>
                                    <p className="text-[9px] font-black uppercase tracking-[0.2em] text-primary">Simulador de Pago Vivo</p>
                                    <h4 className="text-xs font-black uppercase text-slate-900">Proyección según Vía Seleccionada</h4>
                                </div>
                                <Badge variant="outline" className="text-[8px] font-black border-slate-300 text-slate-600 uppercase">
                                    BCV: Bs. {(globalSettings?.bcvRate || 65.50).toFixed(2)}
                                </Badge>
                            </div>

                            {/* BOTONES INTERACTIVOS DE MÉTODOS */}
                            <div className="grid grid-cols-2 gap-2">
                                {[
                                    { id: 'Zelle', label: '⚡ Zelle', sub: 'Incentivo Divisas' },
                                    { id: 'Binance Pay / USDT', label: '🟡 Binance Pay', sub: 'Incentivo Divisas' },
                                    { id: 'Efectivo', label: '💵 Efectivo USD', sub: 'Incentivo Divisas' },
                                    { id: 'Pago Móvil', label: '🇻🇪 Pago Móvil BCV', sub: 'Tasa Oficial VES' },
                                ].map(m => {
                                    const isSelected = (simulatedMethod || 'Zelle') === m.id;
                                    return (
                                        <button
                                            key={m.id}
                                            type="button"
                                            onClick={() => setSimulatedMethod(m.id as any)}
                                            className={cn(
                                                "p-2.5 rounded-xl border text-left transition-all",
                                                isSelected
                                                    ? "bg-slate-900 text-white border-slate-900 shadow-md scale-[1.02]"
                                                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                                            )}
                                        >
                                            <p className="text-[11px] font-black uppercase">{m.label}</p>
                                            <p className={cn("text-[8px] font-bold uppercase", isSelected ? "text-emerald-400" : "text-slate-400")}>{m.sub}</p>
                                        </button>
                                    );
                                })}
                            </div>

                            {/* RESULTADO VIVO DEL SIMULADOR */}
                            {(() => {
                                const activeMethod = simulatedMethod || 'Zelle';
                                const isForeign = ['Zelle', 'Binance Pay / USDT', 'Binance', 'Efectivo'].includes(activeMethod);
                                const simDiscountPct = isForeign ? (discountPercent > 0 ? discountPercent : (globalSettings?.defaultBcvDiscount || 25)) : 0;
                                const simDiscountAmt = (totalAmount * simDiscountPct) / 100;
                                const simNetTotal = Math.max(0, totalAmount - simDiscountAmt);
                                const simVesTotal = simNetTotal * (globalSettings?.bcvRate || 65.50);

                                return (
                                    <div className="p-4 rounded-xl bg-slate-900 text-white space-y-2 font-mono">
                                        <div className="flex justify-between text-[10px] text-slate-400">
                                            <span>Subtotal Bruto BCV:</span>
                                            <span className="font-bold text-white">${totalAmount.toFixed(2)}</span>
                                        </div>
                                        
                                        {simDiscountAmt > 0 && (
                                            <div className="flex justify-between text-[10px] text-emerald-400">
                                                <span>Incentivo Cash Divisas (-{simDiscountPct}%):</span>
                                                <span className="font-bold">-${simDiscountAmt.toFixed(2)}</span>
                                            </div>
                                        )}

                                        <div className="pt-2 border-t border-slate-800 flex justify-between items-baseline">
                                            <span className="text-[10px] font-sans font-black uppercase text-slate-300">Total Neto a Pagar:</span>
                                            <div className="text-right">
                                                <p className="text-lg font-black text-emerald-400">${simNetTotal.toFixed(2)} USD</p>
                                                <p className="text-[9px] text-slate-400 font-bold">Bs. {simVesTotal.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })()}

                            <Button
                                onClick={handleGoToBilling}
                                className="w-full h-10 bg-emerald-600 hover:bg-emerald-500 text-white font-black uppercase text-[10px] tracking-widest rounded-xl shadow-lg"
                            >
                                <DollarSign className="mr-1.5 h-4 w-4" /> GESTIONAR ESTE PAGO EN FACTURACIÓN
                            </Button>
                        </div>
                    )}

                        {/* TARJETA DE AUDITORÍA DE COMPROBANTES REGISTRADOS */}
                        <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-md space-y-4">
                            <h4 className="text-xs font-black uppercase text-slate-900 pb-2 border-b border-slate-100">
                                Comprobantes Registrados ({orderPayments?.length || 0})
                            </h4>
                            {isLoadingPayments ? (
                                <div className="flex justify-center p-4"><Loader2 className="animate-spin h-5 w-5 text-slate-400" /></div>
                            ) : orderPayments && orderPayments.length > 0 ? (
                                <div className="space-y-3">
                                    {orderPayments.map((p, idx) => {
                                        const voucherImg = p.imageUrl || (p as any).paymentReceiptUrl || (p as any).comprobanteUrl || (p as any).receiptUrl || (p as any).retentionImageUrl || (p as any).voucherUrl || '';
                                        return (
                                        <div key={idx} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                                            <div className="flex items-center justify-between">
                                                <div>
                                                    <p className="text-xs font-black uppercase text-slate-900 flex items-center gap-1.5">
                                                        <span className="h-2 w-2 rounded-full bg-emerald-500"></span>
                                                        {p.method} (Abono #{idx + 1})
                                                    </p>
                                                    <p className="text-[9px] font-mono text-slate-500">Ref: {p.referenceNumber || 'N/A'}</p>
                                                    {(p as any).registeredByName && (
                                                        <p className="text-[8px] font-bold text-slate-400 uppercase">Reg: {(p as any).registeredByName}</p>
                                                    )}
                                                </div>
                                                <div className="text-right">
                                                    <p className="text-sm font-black text-emerald-600">${p.amount?.toFixed(2)}</p>
                                                    <Badge variant="outline" className={cn(
                                                        "text-[8px] font-black uppercase border-none px-2 py-0.5",
                                                        p.status === 'verified' ? "bg-emerald-100 text-emerald-800" :
                                                        p.status === 'pending_verification' ? "bg-amber-100 text-amber-800" :
                                                        "bg-rose-100 text-rose-800"
                                                    )}>
                                                        {p.status === 'verified' ? 'Verificado' : p.status === 'pending_verification' ? 'Pendiente' : 'Rechazado'}
                                                    </Badge>
                                                </div>
                                            </div>

                                            {p.notes && (
                                                <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-slate-800 space-y-0.5">
                                                    <p className="text-[8px] font-black uppercase text-amber-700 flex items-center gap-1">
                                                        <FileText className="h-3 w-3 text-amber-600" /> Nota / Observación:
                                                    </p>
                                                    <p className="text-[10px] font-medium leading-tight italic text-slate-700">"{p.notes}"</p>
                                                </div>
                                            )}

                                            {voucherImg && (
                                                <div className="flex items-center gap-2 pt-1">
                                                    <div 
                                                        onClick={() => setZoomImage(voucherImg)} 
                                                        className="relative group h-12 w-16 rounded-lg overflow-hidden border border-emerald-300 cursor-pointer shadow-sm shrink-0 bg-slate-900"
                                                    >
                                                        <img src={voucherImg} alt="Comprobante" className="h-full w-full object-cover" />
                                                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white">
                                                            <Maximize2 className="h-3.5 w-3.5" />
                                                        </div>
                                                    </div>
                                                    <span className="text-[8px] font-bold text-slate-400 uppercase">Ver voucher ampliado</span>
                                                </div>
                                            )}

                                            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200/60">
                                                <Button
                                                    type="button"
                                                    onClick={() => generatePaymentReceiptPDF({
                                                        payment: p,
                                                        allPayments: orderPayments || [],
                                                        order,
                                                        companyProfile: companyProfile || undefined,
                                                        bcvRate: globalSettings?.bcvRate || 65.50,
                                                        paymentIndex: idx + 1
                                                    })}
                                                    className="h-7 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[8px] font-black uppercase tracking-wider flex items-center justify-center gap-1 shadow-sm"
                                                >
                                                    <Printer className="h-3 w-3 text-emerald-400" /> Recibo PDF
                                                </Button>

                                                <Button
                                                    type="button"
                                                    onClick={() => {
                                                        const cleanPhone = formatVenezuelaPhoneE164(order.customerPhone || customerData?.phone || '');
                                                        const receiptCode = `#REC-${(order.id || '').replace('#','').substring(0,8)}-${idx+1}`;
                                                        const waBalance = computeOrderBalanceForWhatsApp(order);
                                                        const text = paymentReceiptMessage({
                                                            customerName: order.customerName,
                                                            orderId: order.id,
                                                            amountPaid: Number(p.amount || 0),
                                                            method: p.method || 'Pago registrado',
                                                            referenceNumber: p.referenceNumber,
                                                            isFullyPaid: waBalance.isPaid,
                                                            remainingListUSD: waBalance.pendingListUSD,
                                                            remainingDivisasUSD: waBalance.pendingDivisasUSD,
                                                            receiptCode,
                                                        });
                                                        window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`, '_blank');
                                                    }}
                                                    className="h-7 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[8px] font-black uppercase tracking-wider flex items-center justify-center gap-1 shadow-sm"
                                                >
                                                    <Send className="h-3 w-3" /> WhatsApp
                                                </Button>
                                            </div>
                                        </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <p className="text-[10px] font-bold text-slate-400 uppercase text-center py-2 italic">Sin abonos o comprobantes adjuntos.</p>
                            )}
                        </div>

                    {/* BOTÓN REPETIR PEDIDO EN 1-CLIC */}
                    <Button 
                        type="button"
                        onClick={() => {
                            onOpenChange(false);
                            setTimeout(() => {
                                router.push(`/dashboard/orders/new?reorderId=${order.id}`);
                            }, 150);
                        }}
                        className="w-full h-11 bg-slate-900 hover:bg-slate-800 text-white font-black uppercase text-[10px] tracking-[0.2em] rounded-xl shadow-lg transition-all"
                    >
                        <Zap className="mr-2 h-4 w-4 text-emerald-400 animate-pulse" /> REPETIR ESTE PEDIDO EN 1-CLIC
                    </Button>

                    {/* BLOQUE DE DOCUMENTOS Y COMUNICACIÓN ORGANIZADO */}
                    <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-3">
                        <p className="text-[9px] font-black uppercase tracking-[0.2em] text-slate-400">Documentación y Reportes</p>
                        <div className="grid grid-cols-2 gap-2">
                            <Button 
                                variant="outline" 
                                disabled={isLoadingItems || itemsWithProductData.length === 0 || isExporting} 
                                className="h-10 font-black uppercase tracking-widest text-[9px] border-slate-200 bg-white shadow-sm rounded-xl" 
                                onClick={handleExportNote}
                            >
                                {isExporting ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Printer className="mr-1 h-4 w-4 text-primary" />} NOTA PDF
                            </Button>

                            <Button 
                                variant="outline" 
                                disabled={isLoadingItems || itemsWithProductData.length === 0} 
                                className="h-10 font-black uppercase tracking-widest text-[9px] border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 shadow-sm rounded-xl" 
                                onClick={handleShareWhatsApp}
                            >
                                <MessageSquare className="mr-1 h-4 w-4 text-emerald-600" /> WHATSAPP
                            </Button>
                        </div>

                        {isStaff && itemsWithProductData.length > 0 && (
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setIsDivisasNoteOpen(true)}
                                className="w-full h-9 border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 font-black uppercase text-[9px] tracking-widest rounded-xl shadow-sm"
                            >
                                <FileCheck className="mr-1.5 h-3.5 w-3.5 text-teal-600" /> ORDEN ENTREGA DIVISAS (SENIAT)
                            </Button>
                        )}

                        {isStaff && itemsWithProductData.length > 0 && (
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setIsEanLabelsOpen(true)}
                                className="w-full h-9 border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-black uppercase text-[9px] tracking-widest rounded-xl shadow-sm"
                            >
                                <Barcode className="mr-1.5 h-3.5 w-3.5 text-emerald-600" /> ETIQUETAS EAN-13 (1.5×1)
                            </Button>
                        )}

                        {isAdmin && (
                            <Button 
                                variant="outline"
                                onClick={handleGoToBilling} 
                                className="w-full h-9 border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 font-black uppercase text-[9px] tracking-widest rounded-xl shadow-sm"
                            >
                                <FileText className="mr-1.5 h-3.5 w-3.5 text-blue-600" /> GESTIONAR EN FACTURACIÓN (1-CLIC)
                            </Button>
                        )}
                    </div>

                    {/* ACCIONES ADMINISTRATIVAS Y CRÍTICAS */}
                    {(editPermission.allowed || canShowDisabledEditHint || canCancelDirectly || canRequestCancellation || (isAdmin && onDeleteOrder)) && (
                        <div className="p-4 rounded-2xl bg-rose-50/50 border border-rose-100 space-y-2">
                            <p className="text-[9px] font-black uppercase tracking-[0.2em] text-rose-500">Edición y Anulación de Pedido</p>

                            {editPermission.allowed && (
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => onActionTrigger('edit')}
                                    className="w-full h-10 border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-black uppercase text-[9px] tracking-widest rounded-xl shadow-sm"
                                >
                                    <Pencil className="mr-1.5 h-3.5 w-3.5 text-indigo-600" /> EDITAR PEDIDO
                                </Button>
                            )}

                            {!editPermission.allowed && canShowDisabledEditHint && (
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => {
                                        onOpenChange(false);
                                        router.push('/dashboard/settings#order-editing-control');
                                    }}
                                    className="w-full h-9 border-amber-200 bg-amber-50/80 text-amber-800 hover:bg-amber-100 font-bold text-[9px] uppercase tracking-wider rounded-xl"
                                >
                                    <Pencil className="mr-1.5 h-3 w-3 text-amber-600" /> Edición deshabilitada · Habilitar en Configuración
                                </Button>
                            )}

                            {(canCancelDirectly || canRequestCancellation) && (
                                <Button 
                                    variant="outline" 
                                    onClick={(e) => { e.preventDefault(); canCancelDirectly ? onCancelOrder() : onRequestCancellation(); }} 
                                    disabled={isCanceling || isRequestingCancellation || isCancellationPending} 
                                    className={cn(
                                        "w-full h-10 border-rose-200 text-rose-600 hover:bg-rose-50 font-black uppercase text-[9px] tracking-widest rounded-xl shadow-sm",
                                        isCancellationPending && "bg-amber-50 text-amber-600 border-amber-200"
                                    )}
                                >
                                    {isCanceling || isRequestingCancellation ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : isCancellationPending ? <Clock className="mr-1.5 h-4 w-4" /> : <XCircle className="mr-1.5 h-4 w-4" />}
                                    {isCancellationPending ? "ANULACIÓN EN TRÁMITE" : "ANULAR ESTE PEDIDO"}
                                </Button>
                            )}

                            {isAdmin && onDeleteOrder && (
                                <Button 
                                    variant="destructive" 
                                    onClick={(e) => { e.preventDefault(); onDeleteOrder(); }} 
                                    className="w-full h-9 bg-rose-600 hover:bg-rose-700 text-white font-black uppercase text-[9px] tracking-widest rounded-xl shadow-md flex items-center justify-center gap-1.5"
                                >
                                    <Trash2 className="h-3.5 w-3.5" /> ELIMINAR REGISTRO BD
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
      </DialogContent>
    </Dialog>

    {showScanner && (
        <QRScanner onScan={handleQRScan} onClose={() => setShowScanner(false)} />
    )}

    <Dialog open={!!zoomImage} onOpenChange={() => setZoomImage(null)}>
        <DialogContent className="max-w-[95vw] sm:max-w-4xl p-0 border-none bg-black/95 flex items-center justify-center rounded-[2rem] overflow-hidden shadow-2xl">
            {zoomImage && <img src={zoomImage} alt="Evidencia Full" className="max-w-full max-h-[85vh] object-contain" />}
        </DialogContent>
    </Dialog>

    {/* DIÁLOGO DE OTORGAR PRÓRROGA */}
    <Dialog open={isExtensionDialogOpen} onOpenChange={setIsExtensionDialogOpen}>
        <DialogContent className="max-w-md bg-white rounded-3xl p-6 space-y-4">
            <DialogHeader>
                <DialogTitle className="text-lg font-black uppercase text-slate-900 flex items-center gap-2">
                    <Clock className="h-5 w-5 text-amber-500" /> Otorgar Prórroga de Crédito
                </DialogTitle>
                <DialogDescription className="text-xs font-semibold text-slate-500">
                    Asigna días de extensión autorizados por Gerencia para congelar el contador de mora.
                </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
                <div className="space-y-1">
                    <Label className="text-[10px] font-black uppercase text-slate-500">Días de Extensión Autorizados</Label>
                    <Input
                        type="number"
                        value={extensionDaysInput}
                        onChange={(e) => setExtensionDaysInput(Number(e.target.value))}
                        className="h-11 font-black text-lg rounded-xl bg-slate-50 border-slate-200"
                    />
                </div>
                <div className="space-y-1">
                    <Label className="text-[10px] font-black uppercase text-slate-500">Justificación / Motivo de Gerencia</Label>
                    <Textarea
                        value={extensionReasonInput}
                        onChange={(e) => setExtensionReasonInput(e.target.value)}
                        placeholder="Ej. Cliente solicitó 10 días adicionales autorizados por Director Comercial..."
                        className="rounded-xl bg-slate-50 border-slate-200 text-xs min-h-[80px]"
                    />
                </div>
            </div>
            <DialogFooter className="flex gap-2">
                <Button variant="ghost" onClick={() => setIsExtensionDialogOpen(false)} className="rounded-xl font-black text-xs uppercase">Cancelar</Button>
                <Button onClick={handleGrantExtension} disabled={isGrantingExtension} className="rounded-xl font-black text-xs uppercase bg-amber-600 hover:bg-amber-700 text-white">
                    {isGrantingExtension ? <Loader2 className="animate-spin h-4 w-4" /> : 'Confirmar Prórroga'}
                </Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>

    <OrderTimelineModal 
      order={order} 
      isOpen={isTimelineOpen} 
      onOpenChange={setIsTimelineOpen} 
    />
    {isStaff && (
      <BarcodeLabelPrintModal
        isOpen={isEanLabelsOpen}
        onOpenChange={setIsEanLabelsOpen}
        products={orderProductsForLabels}
        orderContext={{
          orderId: order.id,
          customerName: order.customerName,
          quantitiesByProductId: orderQuantitiesMap,
          defaultMultiplier: 2,
        }}
      />
    )}
    {isStaff && (
      <DivisasDeliveryNoteModal
        isOpen={isDivisasNoteOpen}
        onOpenChange={setIsDivisasNoteOpen}
        customers={[
          (customerData || fallbackCustomer || {
            id: order.customerId,
            razonSocial: order.customerName,
            rif: finalCustomerRif,
            address: finalCustomerAddress,
            assignedSalespersonName: order.salespersonName,
          }) as Customer,
        ]}
        orders={[order]}
        products={itemsWithProductData.map((i) => i.product).filter(Boolean) as Product[]}
        companyProfile={companyProfile || undefined}
        globalSettings={globalSettings || undefined}
        initialCustomerId={customerData?.id || fallbackCustomer?.id || order.customerId}
        initialOrderId={order.id}
      />
    )}
    </>
  );
}
