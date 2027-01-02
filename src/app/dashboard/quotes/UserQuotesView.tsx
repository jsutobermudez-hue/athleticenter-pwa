'use client';

import React, { useMemo, useState } from 'react';
import { quoteMessage } from '@/lib/whatsapp-templates';
import { sendWhatsAppWithFeedback } from '@/lib/whatsapp-client';
import type { User, Quote, QuoteStatus } from '@/lib/definitions';
import { useCollection, useFirestore, useMemoFirebase } from '@/firebase';
import { useCatalog } from '@/firebase/catalog-context';
import { collection, query, where, limit, Timestamp, serverTimestamp, getDocs, writeBatch, doc } from 'firebase/firestore';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Skeleton } from '@/components/ui/skeleton';
import { QuoteSheetController } from './QuoteSheetController';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { format, differenceInDays, addDays } from 'date-fns';
import { es } from 'date-fns/locale';
import { cn, generateSecureEntityCode } from '@/lib/utils';
import { FileEdit, Send, History, Calendar, Search, AlertTriangle, SortAsc, SortDesc, ClipboardList, Save, MessageCircle, Eye, DollarSign, Award, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { formatVenezuelaPhoneE164 } from '@/lib/whatsapp-gateway';
import { generateQuotePDF } from '@/lib/pdf-generator';

function DashboardMetricCard({
  title,
  value,
  subtitle,
  icon: Icon,
  iconBg,
  iconColor,
  onClick,
  isActive
}: {
  title: string;
  value: string | number;
  subtitle: string;
  icon: React.ElementType;
  iconBg: string;
  iconColor: string;
  onClick?: () => void;
  isActive?: boolean;
}) {
  return (
    <Card 
      onClick={onClick}
      className={cn(
        "border-none shadow-sm rounded-2xl bg-white p-5 flex items-center justify-between transition-all cursor-pointer hover:shadow-md hover:-translate-y-0.5",
        isActive && "ring-2 ring-primary bg-primary/5"
      )}
    >
      <div className="space-y-1">
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">{title}</p>
        <h3 className="text-2xl font-black uppercase tracking-tight text-slate-900">{value}</h3>
        <p className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">{subtitle}</p>
      </div>
      <div className={cn("p-3 rounded-2xl shrink-0 shadow-sm", iconBg, iconColor)}>
        <Icon className="h-6 w-6" />
      </div>
    </Card>
  );
}

function QuoteCard({ quote, onSelect }: { quote: Quote; onSelect: (q: Quote) => void }) {
    const firestore = useFirestore();
    const { products: catalogProducts } = useCatalog();
    const { toast } = useToast();

    const getStatusColor = (status: QuoteStatus) => {
        switch (status) {
            case 'Borrador': return 'bg-slate-400';
            case 'Enviada': return 'bg-blue-500';
            case 'Aceptada': return 'bg-emerald-500';
            case 'Convertida': return 'bg-purple-600';
            case 'Vencida': return 'bg-amber-500';
            case 'Cancelada': return 'bg-rose-500';
            default: return 'bg-muted';
        }
    };
    const statusColor = getStatusColor(quote.status);

    const validUntilDate = quote.expiryDate || (quote as any).validUntil;
    const daysToExpire = validUntilDate && typeof validUntilDate.toDate === 'function' ? differenceInDays(validUntilDate.toDate(), new Date()) : null;
    const isAboutToExpire = daysToExpire !== null && daysToExpire >= 0 && daysToExpire <= 2 && ['Enviada', 'Borrador'].includes(quote.status);

    const loadEnrichedItems = async () => {
        const catalogMap = new Map(catalogProducts.map(p => [p.id, p]));
        let rawItems: any[] = [];
        if (firestore) {
            try {
                const snap = await getDocs(collection(firestore, 'quotes', quote.id, 'quoteItems'));
                rawItems = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            } catch (err) {
                console.warn('[Quote WA] Error al leer quoteItems:', err);
            }
        }
        if (rawItems.length === 0 && Array.isArray((quote as any).items)) {
            rawItems = (quote as any).items;
        }
        return rawItems.map(it => ({
            ...it,
            product: it.product || catalogMap.get(it.productId) || { id: it.productId, name: it.productName || 'EQUIPO', sku: it.sku || it.productId || 'N/A', price: it.unitPrice || 0 }
        }));
    };

    const handleSendWhatsAppQuote = async (e: React.MouseEvent) => {
        e.stopPropagation();
        const cleanPhone = formatVenezuelaPhoneE164(quote.customerPhone || '');
        const enrichedItems = await loadEnrichedItems();
        const itemsCount = enrichedItems.length;

        let pdfBase64: string | undefined = undefined;
        try {
            pdfBase64 = await generateQuotePDF({
                quoteId: quote.id,
                customerName: quote.customerName || 'Cliente',
                customerRif: quote.customerRif,
                quoteItems: enrichedItems,
                salespersonName: quote.salespersonName,
                expiryDate: validUntilDate,
                quote,
                autoSave: false
            });
        } catch (pdfErr) {
            console.warn('[Quote PDF WA] Error:', pdfErr);
        }
        
        const validUntilLabel = validUntilDate && typeof validUntilDate.toDate === 'function' ? format(validUntilDate.toDate(), 'dd/MM/yyyy') : undefined;
        sendWhatsAppWithFeedback({
            phone: cleanPhone,
            message: quoteMessage({ customerName: quote.customerName || 'Cliente', quoteId: quote.id, itemsCount, total: quote.totalAmount || 0, validUntil: validUntilLabel }),
            pdfBase64,
            fileName: `Cotizacion_${quote.id.substring(0, 8)}.pdf`,
            module: 'quotes',
            quoteId: quote.id,
        });
    };

    const handleDuplicateQuote = async (e: React.MouseEvent) => {
        e.stopPropagation();
        if (!firestore) return;
        try {
            const rawName = (quote.customerName || 'Cliente').trim();
            const acronym = rawName.substring(0, 3).toUpperCase().replace(/[^A-Z]/g, 'X');
            const newQuoteId = generateSecureEntityCode('BORR', acronym);

            const itemsSnap = await getDocs(collection(firestore, 'quotes', quote.id, 'quoteItems'));
            const legacyItems = Array.isArray((quote as any).items) ? (quote as any).items : [];
            const sourceItems = itemsSnap.docs.length > 0
                ? itemsSnap.docs.map(d => d.data())
                : legacyItems;

            const qAny = quote as any;
            const batch = writeBatch(firestore);
            const newQuoteRef = doc(firestore, 'quotes', newQuoteId);

            batch.set(newQuoteRef, {
                id: newQuoteId,
                customerId: quote.customerId || '',
                customerName: rawName,
                customerRif: quote.customerRif || '',
                customerPhone: quote.customerPhone || '',
                totalAmount: quote.totalAmount || 0,
                status: 'Borrador',
                salespersonId: quote.salespersonId,
                salespersonName: quote.salespersonName,
                quoteDate: serverTimestamp(),
                expiryDate: Timestamp.fromDate(addDays(new Date(), 15)),
                bcvDiscountSnapshot: qAny.bcvDiscountSnapshot ?? 25,
                earlyPayment7dSnapshot: qAny.earlyPayment7dSnapshot ?? 10,
                earlyPayment15dSnapshot: qAny.earlyPayment15dSnapshot ?? 5,
                bcvRateSnapshot: qAny.bcvRateSnapshot ?? 65.50,
                isNetPrice: Boolean(qAny.isNetPrice),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            });

            for (const it of sourceItems) {
                const itemRef = doc(collection(firestore, `quotes/${newQuoteId}/quoteItems`));
                batch.set(itemRef, {
                    productId: it.productId || it.id || '',
                    quantity: Number(it.quantity) || 1,
                    unitPrice: Number(it.unitPrice ?? it.price) || 0,
                    size: it.size || null,
                    customerId: quote.customerId || '',
                    salespersonId: quote.salespersonId,
                    createdAt: serverTimestamp()
                });
            }

            await batch.commit();
            toast({ title: "Cotización Duplicada", description: `Borrador #${newQuoteId} creado con ${sourceItems.length} ítem(s).` });
        } catch (err: any) {
            console.error('[DuplicateQuote] Error:', err);
            toast({ variant: 'destructive', title: "Fallo al duplicar", description: err?.message || 'No se pudo duplicar la cotización.' });
        }
    };

    return (
        <Card 
            className="group cursor-pointer transition-all hover:border-primary/20 border-primary/5 bg-white p-4 flex flex-col gap-4 rounded-2xl shadow-sm ring-1 ring-primary/5 hover:shadow-md hover:-translate-y-0.5" 
            onClick={() => onSelect(quote)}
        >
            <div className="flex justify-between items-start">
                <div className="space-y-0.5">
                    <p className="text-[7px] font-black text-slate-400 uppercase tracking-widest">EXPEDIENTE</p>
                    <p className="text-[10px] font-bold font-mono text-primary">#{quote.id.substring(0, 8)}</p>
                </div>
                <div className="flex flex-col items-end gap-1">
                    <Badge className={cn("text-[7px] font-black uppercase border-none text-white px-2 h-4.5 rounded-md shadow-sm", statusColor)}>{quote.status}</Badge>
                    {isAboutToExpire && (
                        <Badge variant="destructive" className="text-[7px] font-black uppercase h-4 px-1.5 animate-pulse">
                            ¡Por Vencer!
                        </Badge>
                    )}
                </div>
            </div>
            <div className="space-y-1.5">
                <p className="text-[11px] font-black uppercase truncate leading-tight text-slate-900">{quote.customerName || 'Cliente'}</p>
                <p className="text-[8px] text-slate-400 font-bold uppercase flex items-center gap-1.5">
                    <Calendar className="h-3 w-3" /> {quote.quoteDate && typeof quote.quoteDate.toDate === 'function' ? format(quote.quoteDate.toDate(), 'dd MMM, yy', { locale: es }) : '...'}
                </p>
            </div>
            <div className="pt-2 border-t border-dashed border-slate-100 flex justify-between items-center mt-auto gap-2">
                <div className="space-y-0.5">
                    <p className="text-[7px] font-black text-slate-400 uppercase tracking-widest">INVERSIÓN EST.</p>
                    <p className="text-sm font-black text-slate-900 leading-none">${(quote.totalAmount || 0).toFixed(2)}</p>
                </div>
                <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    <Button 
                        size="sm" 
                        onClick={handleSendWhatsAppQuote}
                        className="h-8 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[9px] uppercase tracking-wider flex items-center gap-1 shadow-sm"
                    >
                        <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                    </Button>
                    <Button 
                        variant="outline" 
                        size="icon" 
                        title="Duplicar propuesta"
                        onClick={handleDuplicateQuote}
                        className="h-8 w-8 rounded-xl border-slate-200 text-slate-600 hover:bg-slate-50"
                    >
                        <Copy className="h-3.5 w-3.5" />
                    </Button>
                    <Button 
                        variant="ghost" 
                        size="icon" 
                        onClick={() => onSelect(quote)}
                        className="h-8 w-8 rounded-xl text-slate-400 group-hover:text-primary transition-colors"
                    >
                        <Eye className="h-4 w-4" />
                    </Button>
                </div>
            </div>
        </Card>
    );
}

export default function UserQuotesView({ currentUser }: { currentUser: User }) {
    const firestore = useFirestore();
    const [selectedQuote, setSelectedQuote] = useState<Quote | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState<QuoteStatus | 'todos'>('todos');
    const [sortBy, setSortBy] = useState<'quoteDate' | 'totalAmount'>('quoteDate');
    const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
    const [openSections, setOpenSections] = useState<string[]>([]);

    const quotesQuery = useMemoFirebase(() => {
        if (!firestore || !currentUser?.id) return null;
        
        const isClient = currentUser.role === 'cliente';
        const filterField = isClient ? 'customerId' : 'salespersonId';
        const filterValue = isClient 
            ? (currentUser.associatedCustomerId || currentUser.id) 
            : currentUser.id;

        return query(
            collection(firestore, 'quotes'), 
            where(filterField, '==', filterValue),
            limit(150)
        );
    }, [firestore, currentUser?.id, currentUser?.role, currentUser?.associatedCustomerId]);

    const { data: rawQuotes, isLoading, error } = useCollection<Quote>(quotesQuery);

    // METRICAS PIPELINE DE MI CARTERA
    const metrics = useMemo(() => {
        if (!rawQuotes) return { totalPipeline: 0, totalCount: 0, draftsCount: 0, activeCount: 0, convertedCount: 0, conversionRate: 0 };
        
        let totalPipeline = 0;
        let totalCount = 0;
        let draftsCount = 0;
        let activeCount = 0;
        let convertedCount = 0;

        rawQuotes.forEach(q => {
            if (q.status !== 'Cancelada') {
                totalPipeline += q.totalAmount || 0;
                totalCount++;
            }
            if (q.status === 'Borrador') draftsCount++;
            else if (['Enviada', 'Aceptada'].includes(q.status)) activeCount++;
            else if (q.status === 'Convertida') convertedCount++;
        });

        const conversionRate = totalCount > 0 ? (convertedCount / totalCount) * 100 : 0;
        return { totalPipeline, totalCount, draftsCount, activeCount, convertedCount, conversionRate };
    }, [rawQuotes]);

    const filteredAndSortedQuotes = useMemo(() => {
        if (!rawQuotes) return [];
        let items = [...rawQuotes];
        
        const term = searchTerm.toLowerCase().trim();
        if (term) {
            items = items.filter(q => 
                q.id.toLowerCase().includes(term) || 
                (q.customerName || '').toLowerCase().includes(term) ||
                (q.customerRif || '').toLowerCase().includes(term)
            );
        }

        if (statusFilter !== 'todos') {
            items = items.filter(q => q.status === statusFilter);
        }

        items.sort((a, b) => {
            const valA = a[sortBy];
            const valB = b[sortBy];
            const compA = valA instanceof Timestamp ? valA.toMillis() : (valA as number);
            const compB = valB instanceof Timestamp ? valB.toMillis() : (valB as number);
            if (compA < compB) return sortOrder === 'asc' ? -1 : 1;
            if (compA > compB) return sortOrder === 'asc' ? 1 : -1;
            return 0;
        });

        return items;
    }, [rawQuotes, searchTerm, statusFilter, sortBy, sortOrder]);

    const groups = useMemo(() => {
        const initial = { 
            borradores: [] as Quote[],
            activos: [] as Quote[], 
            cerrados: [] as Quote[] 
        };
        filteredAndSortedQuotes.forEach(quote => {
            if (quote.status === 'Borrador') initial.borradores.push(quote);
            else if (['Enviada', 'Aceptada'].includes(quote.status)) initial.activos.push(quote);
            else initial.cerrados.push(quote);
        });
        return initial;
    }, [filteredAndSortedQuotes]);

    if (isLoading) return <div className="space-y-4 px-2">{[1, 2, 3].map(i => <Skeleton key={i} className="h-20 w-full rounded-[1.8rem] sm:rounded-[2rem]"/>)}</div>;

    if (error) return <div className="p-16 sm:p-20 text-center flex flex-col items-center justify-center gap-4"><AlertTriangle className="h-10 sm:h-12 w-10 sm:w-12 text-destructive" /><p className="text-[9px] sm:text-[10px] font-black uppercase tracking-[0.3em]">Fallo de Sincronización B2B</p></div>;

    return (
        <div className="flex flex-col gap-6 w-full animate-in fade-in-50 duration-500">
            {/* METRICAS PIPELINE */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mx-1 sm:mx-2">
                <DashboardMetricCard 
                    title="Pipeline de Cotizaciones" 
                    value={`$${metrics.totalPipeline.toLocaleString('en-US', { maximumFractionDigits: 0 })}`} 
                    subtitle={`${metrics.totalCount} Presupuestos Total`} 
                    icon={DollarSign} 
                    iconBg="bg-blue-50" 
                    iconColor="text-blue-500" 
                    onClick={() => setStatusFilter('todos')}
                    isActive={statusFilter === 'todos'}
                />
                <DashboardMetricCard 
                    title="Borradores en Armado" 
                    value={metrics.draftsCount} 
                    subtitle="En Fase de Elaboración" 
                    icon={Save} 
                    iconBg="bg-slate-100" 
                    iconColor="text-slate-600" 
                    onClick={() => setStatusFilter('Borrador')}
                    isActive={statusFilter === 'Borrador'}
                />
                <DashboardMetricCard 
                    title="Ofertas Activas" 
                    value={metrics.activeCount} 
                    subtitle="Enviadas al Cliente" 
                    icon={Send} 
                    iconBg="bg-amber-50" 
                    iconColor="text-amber-500" 
                    onClick={() => setStatusFilter('Enviada')}
                    isActive={statusFilter === 'Enviada' || statusFilter === 'Aceptada'}
                />
                <DashboardMetricCard 
                    title="Tasa de Cierre (%)" 
                    value={`${metrics.conversionRate.toFixed(1)}%`} 
                    subtitle={`${metrics.convertedCount} Pedidos Ganados`} 
                    icon={Award} 
                    iconBg="bg-purple-50" 
                    iconColor="text-purple-600" 
                    onClick={() => setStatusFilter('Convertida')}
                    isActive={statusFilter === 'Convertida'}
                />
            </div>

            {/* FILTROS TÁCTICOS */}
            <Card className="border-none shadow-sm rounded-[1.8rem] sm:rounded-[2rem] bg-white overflow-hidden mx-1 sm:mx-2">
                <CardContent className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6 items-end">
                    <div className="space-y-1.5">
                        <Label className="text-[9px] sm:text-[10px] font-black uppercase text-slate-400 tracking-widest px-1">Búsqueda Directa</Label>
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                            <Input placeholder="BUSCAR PRESUPUESTO / RIF..." className="pl-10 h-10 sm:h-11 bg-slate-50 border-none rounded-xl font-bold text-[11px] sm:text-xs uppercase shadow-inner" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
                        </div>
                    </div>
                    <div className="space-y-1.5">
                        <Label className="text-[9px] sm:text-[10px] font-black uppercase text-slate-400 tracking-widest px-1">Ordenar por</Label>
                        <Select value={sortBy} onValueChange={(v) => setSortBy(v as any)}>
                            <SelectTrigger className="h-10 sm:h-11 bg-slate-50 border-none rounded-xl font-bold uppercase text-[10px] shadow-inner"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="quoteDate" className="font-bold text-[10px] uppercase">Más Recientes</SelectItem>
                                <SelectItem value="totalAmount" className="font-bold text-[10px] uppercase">Monto Estimado</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="flex gap-2">
                        <Button variant={sortOrder === 'desc' ? 'default' : 'outline'} size="sm" className="h-10 sm:h-11 flex-1 rounded-xl font-black uppercase text-[8px] sm:text-[9px] tracking-widest border-slate-100" onClick={() => setSortOrder('desc')}>
                            <SortDesc className="h-3.5 sm:h-4 w-3.5 sm:w-4 mr-1.5 sm:mr-2" /> DESC
                        </Button>
                        <Button variant={sortOrder === 'asc' ? 'default' : 'outline'} size="sm" className="h-10 sm:h-11 flex-1 rounded-xl font-black uppercase text-[8px] sm:text-[9px] tracking-widest border-slate-100" onClick={() => setSortOrder('asc')}>
                            <SortAsc className="h-3.5 sm:h-4 w-3.5 sm:w-4 mr-1.5 sm:mr-2" /> ASC
                        </Button>
                    </div>
                </CardContent>
            </Card>

            <Accordion type="multiple" value={openSections} onValueChange={setOpenSections} className="space-y-4 mx-1 sm:mx-2 pb-20">
                {[
                    { key: 'borradores', label: 'Borradores en Curso', icon: Save, color: 'slate', items: groups.borradores, desc: 'Propuestas en fase de configuración' },
                    { key: 'activos', label: 'Ofertas Activas', icon: Send, color: 'blue', items: groups.activos, desc: 'Enviadas y esperando aceptación' },
                    { key: 'cerrados', label: 'Historial Comercial', icon: History, color: 'emerald', items: groups.cerrados, desc: 'Convertidas, canceladas o vencidas' }
                ].map(section => (
                    <AccordionItem key={section.key} value={section.key} className={cn("border-none rounded-[1.8rem] sm:rounded-[2.5rem] bg-white shadow-sm ring-1 ring-primary/5 overflow-hidden transition-all", section.key === 'borradores' && section.items.length > 0 && "ring-2 ring-primary/20 bg-primary/5")}>
                        <AccordionTrigger className="px-6 sm:px-8 py-5 sm:py-6 hover:no-underline group">
                            <div className="flex items-center gap-4 sm:gap-5 text-left flex-1">
                                <div className={cn("p-2.5 sm:p-3 rounded-xl sm:rounded-2xl shadow-sm transition-transform group-data-[state=open]:rotate-12", `bg-${section.color}-50 text-${section.color}-600`)}>
                                    <section.icon className="h-5 sm:h-6 w-5 sm:w-6" />
                                </div>
                                <div className="space-y-0.5">
                                    <h3 className="text-sm sm:text-base font-black uppercase tracking-tight text-slate-900">{section.label}</h3>
                                    <p className="text-[8px] sm:text-[9px] text-muted-foreground font-black uppercase tracking-[0.2em]">{section.desc}</p>
                                </div>
                                {section.items.length > 0 && (section.key === 'activos' || section.key === 'borradores') ? (
                                    <Badge variant="destructive" className="ml-auto mr-4 bg-rose-600 text-white font-black h-6 sm:h-7 px-2.5 sm:px-3 rounded-lg text-[10px] sm:text-xs shrink-0 animate-pulse flex items-center gap-1 shadow-sm">
                                        <AlertTriangle className="h-3 w-3" /> PENDIENTE ({section.items.length})
                                    </Badge>
                                ) : (
                                    <Badge variant="secondary" className="ml-auto mr-4 bg-slate-100 text-slate-600 font-black h-6 sm:h-7 px-2 sm:px-3 rounded-lg text-[10px] sm:text-xs">{section.items.length}</Badge>
                                )}
                            </div>
                        </AccordionTrigger>
                        <AccordionContent className="px-6 sm:px-8 pb-6 sm:pb-8 pt-2">
                            {section.items.length > 0 ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                                    {section.items.map(quote => <QuoteCard key={quote.id} quote={quote} onSelect={setSelectedQuote} />)}
                                </div>
                            ) : (
                                <div className="py-10 sm:py-12 border-2 border-dashed rounded-[1.5rem] sm:rounded-[2rem] bg-slate-50/50 flex flex-col items-center justify-center gap-3 opacity-30">
                                    <ClipboardList className="h-7 sm:h-8 w-7 sm:w-8 text-slate-300" />
                                    <p className="text-[9px] sm:text-[10px] font-black uppercase tracking-[0.3em]">Sin presupuestos registrados</p>
                                </div>
                            )}
                        </AccordionContent>
                    </AccordionItem>
                ))}
            </Accordion>

            {selectedQuote && <QuoteSheetController quote={selectedQuote} onOpenChange={(open) => !open && setSelectedQuote(null)} />}
        </div>
    );
}
