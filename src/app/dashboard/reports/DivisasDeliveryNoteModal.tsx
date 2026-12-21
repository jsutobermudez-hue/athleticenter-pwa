'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { useFirestore } from '@/firebase';
import type {
  CompanyProfile,
  Customer,
  FinancialSettings,
  Order,
  OrderItemClient,
  Product,
} from '@/lib/definitions';
import { roundCurrency } from '@/lib/billing';
import { generateSeniatDivisasDeliveryNotePDF } from '@/lib/pdf-generator';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  FileCheck,
  Loader2,
  Printer,
  Search,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

export interface DivisasDeliveryNoteModalProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  customers: Customer[];
  orders: Order[];
  products: Product[];
  companyProfile?: Partial<CompanyProfile>;
  globalSettings?: FinancialSettings;
  initialCustomerId?: string;
  initialOrderId?: string;
}

function getOrderTimestampMs(order: Order): number {
  const raw = (order.orderDate || order.createdAt) as any;
  if (!raw) return 0;
  if (typeof raw.toDate === 'function') return raw.toDate().getTime();
  const d = new Date(raw);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

export function DivisasDeliveryNoteModal({
  isOpen,
  onOpenChange,
  customers = [],
  orders = [],
  products = [],
  companyProfile,
  globalSettings,
  initialCustomerId,
  initialOrderId,
}: DivisasDeliveryNoteModalProps) {
  const firestore = useFirestore();
  const { toast } = useToast();

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState('');

  const [orderItems, setOrderItems] = useState<OrderItemClient[]>([]);
  const [isLoadingItems, setIsLoadingItems] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  const [documentNumber, setDocumentNumber] = useState('');
  const [controlNumber, setControlNumber] = useState('');
  const [divisasDiscountPct, setDivisasDiscountPct] = useState<number>(
    globalSettings?.defaultBcvDiscount ?? 25
  );
  const [destinationAddress, setDestinationAddress] = useState('');
  const [transferReason, setTransferReason] = useState(
    'DESPACHO DE MERCANCÍA — FACTURACIÓN EN EL MISMO PERÍODO FISCAL (ART. 55 LEY IVA)'
  );
  const [carrierName, setCarrierName] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverId, setDriverId] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [packagesCount, setPackagesCount] = useState('');
  const [includePhotos, setIncludePhotos] = useState(true);
  const [preprintedMode, setPreprintedMode] = useState(false);

  const productsByKey = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      if (p.id) map.set(p.id, p);
      if (p.sku) map.set(p.sku, p);
    }
    return map;
  }, [products]);

  const { matchedOrderById, matchedCustomerIdsByOrder } = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    const customerIds = new Set<string>();
    const customerRifs = new Set<string>();
    const customerNames = new Set<string>();
    let matchedOrder: Order | null = null;

    if (q) {
      for (const o of orders) {
        const idMatch = (o.id || '').toLowerCase().includes(q);
        const spMatch = (o.salespersonName || '').toLowerCase().includes(q);
        if (idMatch || spMatch) {
          if (o.customerId) customerIds.add(o.customerId);
          if (o.customerRif) customerRifs.add(o.customerRif.toLowerCase().trim());
          if (o.customerName) customerNames.add(o.customerName.toLowerCase().trim());
          if (idMatch && (!matchedOrder || getOrderTimestampMs(o) > getOrderTimestampMs(matchedOrder))) {
            matchedOrder = o;
          }
        }
      }
    }

    return {
      matchedOrderById: matchedOrder,
      matchedCustomerIdsByOrder: { customerIds, customerRifs, customerNames },
    };
  }, [orders, searchTerm]);

  const sortedCustomers = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    const list = [...customers].sort((a, b) =>
      (a.razonSocial || '').localeCompare(b.razonSocial || '')
    );
    if (!q) return list;
    return list.filter((c) => {
      const name = (c.razonSocial || '').toLowerCase();
      const rif = (c.rif || '').toLowerCase();
      const sp = (c.assignedSalespersonName || '').toLowerCase();
      const matchesDirect = name.includes(q) || rif.includes(q) || sp.includes(q);
      const matchesOrder =
        (c.id && matchedCustomerIdsByOrder.customerIds.has(c.id)) ||
        (rif && matchedCustomerIdsByOrder.customerRifs.has(rif.trim())) ||
        (name && matchedCustomerIdsByOrder.customerNames.has(name.trim()));
      return matchesDirect || matchesOrder;
    });
  }, [customers, searchTerm, matchedCustomerIdsByOrder]);

  useEffect(() => {
    if (!isOpen) return;
    if (initialCustomerId) {
      setSearchTerm('');
      setSelectedCustomerId(initialCustomerId);
      if (initialOrderId) {
        setSelectedOrderId(initialOrderId);
      }
    }
  }, [isOpen, initialCustomerId, initialOrderId]);

  useEffect(() => {
    if (!isOpen) return;
    if (sortedCustomers.length === 0) {
      setSelectedCustomerId('');
      return;
    }

    if (matchedOrderById) {
      const matchedCustomer = sortedCustomers.find(
        (c) =>
          c.id === matchedOrderById.customerId ||
          (matchedOrderById.customerRif &&
            (c.rif || '').toLowerCase().trim() === matchedOrderById.customerRif.toLowerCase().trim()) ||
          (matchedOrderById.customerName &&
            (c.razonSocial || '').toLowerCase().trim() === matchedOrderById.customerName.toLowerCase().trim())
      );
      if (matchedCustomer?.id) {
        setSelectedCustomerId(matchedCustomer.id);
        setSelectedOrderId(matchedOrderById.id);
        return;
      }
    }

    if (!selectedCustomerId || !sortedCustomers.some((c) => c.id === selectedCustomerId)) {
      const q = searchTerm.toLowerCase().trim();
      if (!q && !initialCustomerId) {
        const mango = sortedCustomers.find((c) => /mango/i.test(c.razonSocial || ''));
        setSelectedCustomerId((mango || sortedCustomers[0]).id || '');
      } else {
        setSelectedCustomerId(sortedCustomers[0].id || '');
      }
    }
  }, [isOpen, sortedCustomers, selectedCustomerId, searchTerm, initialCustomerId, matchedOrderById]);

  const currentCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const customerOrders = useMemo(() => {
    if (!currentCustomer) return [];
    const cid = currentCustomer.id;
    const cRif = (currentCustomer.rif || '').toLowerCase().trim();
    const cName = (currentCustomer.razonSocial || '').toLowerCase().trim();

    return orders
      .filter(
        (o) =>
          o.customerId === cid ||
          (cRif && (o.customerRif || '').toLowerCase().trim() === cRif) ||
          (cName && (o.customerName || '').toLowerCase().trim() === cName)
      )
      .sort((a, b) => getOrderTimestampMs(b) - getOrderTimestampMs(a));
  }, [orders, currentCustomer]);

  useEffect(() => {
    if (customerOrders.length > 0) {
      if (!customerOrders.some((o) => o.id === selectedOrderId)) {
        setSelectedOrderId(customerOrders[0].id);
      }
    } else {
      setSelectedOrderId('');
      setOrderItems([]);
    }
  }, [customerOrders, selectedOrderId]);

  const selectedOrder = useMemo(
    () => customerOrders.find((o) => o.id === selectedOrderId) || null,
    [customerOrders, selectedOrderId]
  );

  // Al cambiar de pedido o cliente, actualizar valores por defecto del formulario
  useEffect(() => {
    if (!selectedOrder) return;
    const suffix = selectedOrder.id.slice(-3).toUpperCase();
    setDocumentNumber(`OE-${format(new Date(), 'yyyyMMdd')}-${suffix}`);
    setDestinationAddress(currentCustomer?.address || '');
    setCarrierName(selectedOrder.carrier || '');
    setPackagesCount(selectedOrder.packageCount ? String(selectedOrder.packageCount) : '');

    const orderIsNet = Boolean(
      (selectedOrder as any).isNetPrice || (selectedOrder as any).incentivesApplied
    );
    const snapDisc =
      selectedOrder.bcvDiscountSnapshot !== undefined
        ? Number(selectedOrder.bcvDiscountSnapshot)
        : globalSettings?.defaultBcvDiscount ?? 25;
    setDivisasDiscountPct(orderIsNet ? 0 : snapDisc);
  }, [selectedOrder?.id, currentCustomer?.address, globalSettings?.defaultBcvDiscount]);

  // Cargar líneas del pedido en vivo desde Firestore
  useEffect(() => {
    if (!isOpen || !firestore || !selectedOrder?.id) {
      setOrderItems([]);
      return;
    }
    let active = true;
    setIsLoadingItems(true);

    getDocs(collection(firestore, 'orders', selectedOrder.id, 'orderItems'))
      .then((snap) => {
        if (!active) return;
        const rows: OrderItemClient[] = snap.docs.map((d) => {
          const data = d.data() as any;
          const productId = String(data.productId || '');
          const matched = productsByKey.get(productId);
          const fallbackProduct: Product = matched || {
            id: productId,
            sku: productId || 'S/C',
            name: String(data.productName || data.name || productId || 'PRODUCTO'),
            category: String(data.category || ''),
            stockLevel: 0,
            price: Number(data.unitPrice || 0),
            priceCashUSD: Number(data.unitPrice || 0),
            cost: 0,
            userId: '',
          };
          return {
            id: d.id,
            productId,
            quantity: Number(data.quantity || 0),
            unitPrice: Number(data.unitPrice || fallbackProduct.price || 0),
            size: data.size || undefined,
            isNetPrice: data.isNetPrice,
            product: fallbackProduct,
          } as OrderItemClient;
        });

        rows.sort((a, b) =>
          (a.product?.sku || a.productId).localeCompare(b.product?.sku || b.productId)
        );
        setOrderItems(rows);
      })
      .catch((err) => {
        console.error('[DivisasDeliveryNoteModal] Error cargando ítems:', err);
        if (active) {
          setOrderItems([]);
          toast({
            variant: 'destructive',
            title: 'Error cargando ítems del pedido',
            description: 'No se pudieron leer las líneas desde Firestore.',
          });
        }
      })
      .finally(() => {
        if (active) setIsLoadingItems(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, firestore, selectedOrder?.id, productsByKey, toast]);

  const isOrderNetPrice = Boolean(
    selectedOrder && ((selectedOrder as any).isNetPrice || (selectedOrder as any).incentivesApplied)
  );
  const bcvRate = Number(globalSettings?.bcvRate || 936.3518);

  const previewRows = useMemo(() => {
    return orderItems.map((it) => {
      const listUnit = roundCurrency(it.unitPrice || it.product?.price || 0);
      const itemNet = Boolean(isOrderNetPrice || (it as any).isNetPrice);
      const divisasUnit = itemNet
        ? listUnit
        : roundCurrency(listUnit * (1 - Number(divisasDiscountPct || 0) / 100));
      const subtotalDivisas = roundCurrency(divisasUnit * Number(it.quantity || 0));
      return {
        ...it,
        listUnit,
        divisasUnit,
        subtotalDivisas,
      };
    });
  }, [orderItems, divisasDiscountPct, isOrderNetPrice]);

  const summary = useMemo(() => {
    let totalUnits = 0;
    let totalDivisasUSD = 0;
    let totalListUSD = 0;
    for (const r of previewRows) {
      totalUnits += Number(r.quantity || 0);
      totalDivisasUSD = roundCurrency(totalDivisasUSD + r.subtotalDivisas);
      totalListUSD = roundCurrency(totalListUSD + roundCurrency(r.listUnit * Number(r.quantity || 0)));
    }
    const equivBs = roundCurrency(totalDivisasUSD * bcvRate);
    return { totalUnits, totalDivisasUSD, totalListUSD, equivBs };
  }, [previewRows, bcvRate]);

  const handleGeneratePdf = async () => {
    if (!selectedOrder || !currentCustomer || orderItems.length === 0) {
      toast({
        variant: 'destructive',
        title: 'Datos incompletos',
        description: 'Selecciona un cliente y un pedido con productos antes de generar el PDF.',
      });
      return;
    }
    setIsGeneratingPdf(true);
    try {
      await generateSeniatDivisasDeliveryNotePDF({
        orderId: selectedOrder.id,
        documentNumber: documentNumber.trim() || `OE-${selectedOrder.id}`,
        controlNumber: controlNumber.trim() || undefined,
        issueDate: new Date(),
        customerName: currentCustomer.razonSocial || selectedOrder.customerName,
        customerRif: currentCustomer.rif || selectedOrder.customerRif,
        customerAddress: currentCustomer.address,
        destinationAddress: destinationAddress.trim() || undefined,
        salespersonName: selectedOrder.salespersonName || currentCustomer.assignedSalespersonName,
        orderItems,
        companyProfile,
        divisasDiscountPct: Number(divisasDiscountPct || 0),
        isNetPrice: isOrderNetPrice,
        bcvRate,
        transferReason,
        carrierName,
        driverName,
        driverId,
        vehiclePlate,
        packagesCount,
        includePhotos,
        preprintedMode,
        autoSave: true,
      });
      toast({
        title: 'Orden de Entrega generada',
        description: `PDF SENIAT en divisas descargado para ${currentCustomer.razonSocial} (#${selectedOrder.id}).`,
      });
    } catch (err) {
      console.error('[DivisasDeliveryNoteModal] Error generando PDF:', err);
      toast({
        variant: 'destructive',
        title: 'Error generando PDF',
        description: 'Ocurrió un problema al construir el documento.',
      });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl w-full p-0 rounded-[2.5rem] overflow-hidden border-none shadow-2xl bg-white max-h-[94vh] flex flex-col">
        <DialogHeader className="p-6 sm:p-7 bg-slate-900 text-white shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-2xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center border border-emerald-500/30">
                <FileCheck className="h-6 w-6" />
              </div>
              <div>
                <DialogTitle className="text-lg sm:text-xl font-black uppercase tracking-tight text-white">
                  Orden / Nota de Entrega en Divisas (SENIAT)
                </DialogTitle>
                <DialogDescription className="text-[11px] font-bold text-slate-300 uppercase tracking-wider mt-0.5">
                  PA SNAT/2011/00071 (Arts. 13, 20 y 21) · Precio unitario en divisas, subtotal por ítem y suma total
                </DialogDescription>
              </div>
            </div>
            <Badge className="bg-rose-500/20 text-rose-200 border border-rose-400/40 text-[10px] font-black uppercase">
              Sin Derecho a Crédito Fiscal
            </Badge>
          </div>
        </DialogHeader>

        <ScrollArea className="flex-1 px-6 sm:px-8 py-6">
          <div className="space-y-6">
            {/* Selector Cliente + Pedido */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 p-4 rounded-3xl border border-slate-200/80">
              <div className="space-y-1.5">
                <Label className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                  Buscar Cliente / RIF / N° Pedido / Vendedor
                </Label>
                <div className="relative">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Ej: Luis, Mango, P-LUI, Fabio, J299682950..."
                    className="pl-9 h-10 rounded-xl bg-white text-xs font-bold"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                  Cliente ({sortedCustomers.length})
                </Label>
                <Select value={selectedCustomerId} onValueChange={setSelectedCustomerId}>
                  <SelectTrigger className="h-10 rounded-xl bg-white text-xs font-black uppercase">
                    <SelectValue placeholder="Seleccionar cliente..." />
                  </SelectTrigger>
                  <SelectContent>
                    {sortedCustomers.map((c) => (
                      <SelectItem key={c.id} value={c.id!} className="text-xs font-bold uppercase">
                        {c.razonSocial} ({c.rif})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                  Pedido ({customerOrders.length})
                </Label>
                <Select
                  value={selectedOrderId}
                  onValueChange={setSelectedOrderId}
                  disabled={customerOrders.length === 0}
                >
                  <SelectTrigger className="h-10 rounded-xl bg-white text-xs font-black uppercase">
                    <SelectValue placeholder="Sin pedidos registrados" />
                  </SelectTrigger>
                  <SelectContent>
                    {customerOrders.map((o) => {
                      const ms = getOrderTimestampMs(o);
                      const dt = ms ? format(new Date(ms), 'dd/MM/yyyy', { locale: es }) : 'N/D';
                      return (
                        <SelectItem key={o.id} value={o.id} className="text-xs font-bold uppercase">
                          #{o.id} · {dt} · ${Number(o.totalAmount || 0).toFixed(2)} ({o.status})
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Datos fiscales SENIAT & Transporte */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-white p-4 rounded-3xl border border-slate-200">
              <div className="space-y-1">
                <Label className="text-[10px] font-black uppercase text-slate-500">N° Orden de Entrega</Label>
                <Input
                  value={documentNumber}
                  onChange={(e) => setDocumentNumber(e.target.value)}
                  className="h-9 rounded-xl text-xs font-bold uppercase"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-black uppercase text-slate-500">N° Control (Opcional)</Label>
                <Input
                  value={controlNumber}
                  onChange={(e) => setControlNumber(e.target.value)}
                  placeholder="00-0000000"
                  className="h-9 rounded-xl text-xs font-bold uppercase"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-black uppercase text-slate-500">% Dcto Pago Divisas</Label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={divisasDiscountPct}
                  onChange={(e) => setDivisasDiscountPct(Number(e.target.value || 0))}
                  className="h-9 rounded-xl text-xs font-black"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-black uppercase text-slate-500">Bultos / Cajas</Label>
                <Input
                  value={packagesCount}
                  onChange={(e) => setPackagesCount(e.target.value)}
                  placeholder="Ej: 12 cajas"
                  className="h-9 rounded-xl text-xs font-bold"
                />
              </div>

              <div className="md:col-span-2 space-y-1">
                <Label className="text-[10px] font-black uppercase text-slate-500">Dirección de Destino</Label>
                <Input
                  value={destinationAddress}
                  onChange={(e) => setDestinationAddress(e.target.value)}
                  className="h-9 rounded-xl text-xs font-semibold uppercase"
                />
              </div>
              <div className="md:col-span-2 space-y-1">
                <Label className="text-[10px] font-black uppercase text-slate-500">Motivo del Traslado (SENIAT Art. 20)</Label>
                <Input
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                  className="h-9 rounded-xl text-xs font-semibold uppercase"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-[10px] font-black uppercase text-slate-500 flex items-center gap-1">
                  <Truck className="h-3 w-3" /> Transportista
                </Label>
                <Input
                  value={carrierName}
                  onChange={(e) => setCarrierName(e.target.value)}
                  placeholder="Opcional"
                  className="h-9 rounded-xl text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-black uppercase text-slate-500">Chofer</Label>
                <Input
                  value={driverName}
                  onChange={(e) => setDriverName(e.target.value)}
                  placeholder="Opcional"
                  className="h-9 rounded-xl text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-black uppercase text-slate-500">C.I. Chofer</Label>
                <Input
                  value={driverId}
                  onChange={(e) => setDriverId(e.target.value)}
                  placeholder="V-..."
                  className="h-9 rounded-xl text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-black uppercase text-slate-500">Placa Vehículo</Label>
                <Input
                  value={vehiclePlate}
                  onChange={(e) => setVehiclePlate(e.target.value)}
                  placeholder="Opcional"
                  className="h-9 rounded-xl text-xs uppercase"
                />
              </div>
            </div>

            {/* Opciones de impresión */}
            <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50 px-4 py-3 rounded-2xl border border-slate-200/80">
              <div className="flex items-center gap-6 flex-wrap">
                <div className="flex items-center gap-2">
                  <Switch checked={includePhotos} onCheckedChange={setIncludePhotos} id="opt-photos" />
                  <Label htmlFor="opt-photos" className="text-xs font-bold text-slate-700 cursor-pointer">
                    Incluir fotos de productos
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <Switch checked={preprintedMode} onCheckedChange={setPreprintedMode} id="opt-preprint" />
                  <Label htmlFor="opt-preprint" className="text-xs font-bold text-slate-700 cursor-pointer">
                    Forma Libre Preimpresa (deja libre encabezado de imprenta SENIAT)
                  </Label>
                </div>
              </div>
              <span className="text-[10px] font-bold text-slate-500 flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                Tasa BCV ref: Bs. {bcvRate.toFixed(4)} / USD
              </span>
            </div>

            {/* Vista previa de ítems y totales en Divisas */}
            <div className="rounded-3xl border border-slate-200 overflow-hidden bg-white">
              <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-widest">
                  Vista Previa — Precios en Divisas ({previewRows.length} ítems · {summary.totalUnits} uds)
                </span>
                <span className="text-xs font-black text-emerald-400">
                  Total Divisas: $ {summary.totalDivisasUSD.toFixed(2)} USD
                </span>
              </div>

              {isLoadingItems ? (
                <div className="p-10 flex items-center justify-center gap-2 text-slate-500 text-xs font-bold">
                  <Loader2 className="h-4 w-4 animate-spin" /> Cargando productos del pedido...
                </div>
              ) : previewRows.length === 0 ? (
                <div className="p-8 text-center text-xs font-bold text-slate-400 uppercase">
                  No hay productos registrados para este pedido.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-64 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-100 text-slate-600 uppercase text-[10px] font-black sticky top-0">
                      <tr>
                        <th className="px-3 py-2 text-left">Código</th>
                        <th className="px-3 py-2 text-left">Producto</th>
                        <th className="px-3 py-2 text-center">Cant</th>
                        <th className="px-3 py-2 text-right">Lista BCV</th>
                        <th className="px-3 py-2 text-right">P. Unit. Divisas</th>
                        <th className="px-3 py-2 text-right">Subtotal Divisas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewRows.map((row) => (
                        <tr key={row.id || row.productId} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono font-bold text-slate-600">
                            {row.product?.sku || row.productId}
                          </td>
                          <td className="px-3 py-2 font-bold text-slate-900 uppercase">
                            {row.product?.name}
                            {row.size ? (
                              <span className="ml-1.5 text-[10px] text-slate-500">[TALLA: {row.size}]</span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 text-center font-black">{row.quantity}</td>
                          <td className="px-3 py-2 text-right text-slate-400">${row.listUnit.toFixed(2)}</td>
                          <td className="px-3 py-2 text-right font-bold text-slate-800">
                            ${row.divisasUnit.toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-right font-black text-emerald-700">
                            ${row.subtotalDivisas.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </ScrollArea>

        <DialogFooter className="p-5 sm:p-6 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="text-left space-y-0.5">
            <p className="text-[11px] font-black uppercase text-slate-800">
              Total Divisas: <span className="text-emerald-700">$ {summary.totalDivisasUSD.toFixed(2)} USD</span>
              <span className="mx-2 text-slate-300">|</span>
              Ref. BCV: Bs. {summary.equivBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </p>
            <p className="text-[10px] font-semibold text-slate-500">
              Cumple PA SNAT/2011/00071 · Sin derecho a crédito fiscal · Facturar dentro del mismo período fiscal.
            </p>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <Button variant="outline" onClick={() => onOpenChange(false)} className="h-11 rounded-xl font-bold text-xs">
              Cerrar
            </Button>
            <Button
              onClick={handleGeneratePdf}
              disabled={isGeneratingPdf || isLoadingItems || previewRows.length === 0}
              className="h-11 px-6 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider shadow-lg"
            >
              {isGeneratingPdf ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Generando PDF...
                </>
              ) : (
                <>
                  <Printer className="h-4 w-4 mr-2" /> Generar Nota de Entrega (PDF)
                </>
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
