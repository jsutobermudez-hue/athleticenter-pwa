'use client';

import React, { useState, useMemo, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { 
    Search, 
    Loader2, 
    Filter, 
    Download, 
    Boxes, 
    TrendingUp, 
    AlertTriangle, 
    ArrowUpRight, 
    ShieldAlert, 
    Tag, 
    Sparkles, 
    Zap,
    LayoutGrid,
    List,
    X,
    Info,
    Plus,
    PackageSearch,
    DollarSign,
    MapPin,
    Eye,
    History,
    FileText,
    Flame,
    Barcode
} from 'lucide-react';
import { NewProductDialog } from './manage-inventory-dialog';
import type { Product, Offer, FinancialSettings, CompanyProfile, StockMovement, PurchaseOrder } from '@/lib/definitions';
import { RestockPriorityReportModal } from '../reports/RestockPriorityReportModal';
import { BarcodeLabelPrintModal } from './BarcodeLabelPrintModal';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useCollection, useFirestore, useMemoFirebase, useUser, useDoc } from '@/firebase';
import { useCatalog } from '@/firebase/catalog-context';
import { collection, collectionGroup, getDocs, query, limit, doc, Timestamp, orderBy } from 'firebase/firestore';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { ProductDetailsSheet } from './product-details-sheet';
import { DeleteProductDialog } from './delete-product-dialog';
import { ProductCard } from '@/components/dashboard/ProductCard';
import { generateInventoryReportPDF } from '@/lib/pdf-generator';
import {
    extractInventoryFilterOptions,
    filterInventoryProducts,
    buildInventoryFilterTitle,
    buildSoldUnitsByProductMap,
    type InventoryStockFilter,
} from '@/lib/inventory-filter';
import { cn } from '@/lib/utils';
import { subDays, isAfter, format } from 'date-fns';

export const dynamic = 'force-dynamic';

const getStatus = (stock: number) => {
    if (stock === 0) return 'Agotado';
    if (stock < 20) return 'Pocas existencias';
    return 'En stock';
};

function SummaryCard({ title, value, subValue, icon: Icon, colorClass, onClick, alert = false, isActive = false }: any) {
    return (
        <Card 
            className={cn(
                "terminal-card group transition-all",
                onClick && "cursor-pointer hover:shadow-2xl hover:-translate-y-1 active:scale-95",
                alert && !isActive && "ring-2 ring-rose-500/20",
                isActive && "ring-2 ring-primary bg-primary/5 shadow-lg"
            )}
            onClick={onClick}
        >
            <CardContent className="p-6">
                <div className="flex justify-between items-start mb-4">
                    <p className={cn("text-[10px] font-black uppercase tracking-widest", isActive ? "text-primary" : "text-slate-400")}>{title}</p>
                    <div className={cn(
                        "p-2.5 rounded-xl transition-transform group-hover:rotate-12", 
                        colorClass, isActive && "bg-primary text-white shadow-lg")}>
                        <Icon className="h-4 w-4" />
                    </div>
                </div>
                <div className="flex items-baseline justify-between">
                    <h3 className={cn("text-2xl font-black tracking-tighter text-slate-900 leading-none", alert && !isActive && "text-rose-600")}>{value}</h3>
                    {onClick && !isActive && <ArrowUpRight className="h-3 w-3 text-slate-300 opacity-0 group-hover:opacity-100 transition-opacity" />}
                    {onClick && isActive && <X className="h-4 w-4 text-primary animate-in zoom-in" />}
                </div>
                <p className="text-[9px] font-bold text-muted-foreground uppercase mt-2">{subValue}</p>
            </CardContent>
        </Card>
    );
}

function InventoryContent() {
  const firestore = useFirestore();
  const { user, profile: currentUser, isUserLoading } = useUser();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [productToDelete, setProductToDelete] = useState<Product | null>(null);
  const [isRestockModalOpen, setIsRestockModalOpen] = useState(false);
  const [isBarcodeModalOpen, setIsBarcodeModalOpen] = useState(false);
  const [isGeneratingAuditPdf, setIsGeneratingAuditPdf] = useState(false);
  
  const [catalogFilter, setCatalogFilter] = useState<'todos' | 'offers' | 'new' | 'active'>('todos');
  const [stockStatusFilter, setStockStatusFilter] = useState('todos');
  const [categoryFilter, setCategoryFilter] = useState('todos');
  const [brandFilter, setBrandFilter] = useState('todos');
  const [disciplineFilter, setDisciplineFilter] = useState('todos');
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'table' | 'history'>('grid');

  const { products: inventory, isLoading: isLoadingInventory } = useCatalog();

  const settingsRef = useMemoFirebase(() => firestore ? doc(firestore, 'system', 'financials') : null, [firestore]);
  const { data: globalSettings } = useDoc<FinancialSettings>(settingsRef);

  const companyProfileRef = useMemoFirebase(() => (firestore ? doc(firestore, 'companyProfile', 'main') : null), [firestore]);
  const { data: companyProfile } = useDoc<CompanyProfile>(companyProfileRef);

  const offersCollection = useMemoFirebase(() => (firestore ? query(collection(firestore, 'offers'), limit(50)) : null), [firestore]);
  const { data: allOffers, isLoading: isLoadingOffers } = useCollection<Offer>(offersCollection);

  const stockMovementsQuery = useMemoFirebase(() => (firestore ? query(collection(firestore, 'stockMovements'), orderBy('timestamp', 'desc'), limit(150)) : null), [firestore]);
  const { data: stockMovements, isLoading: isLoadingMovements } = useCollection<StockMovement>(stockMovementsQuery);

  useEffect(() => {
    const statusQuery = searchParams.get('status');
    if (statusQuery === 'low') setStockStatusFilter('low');
    const skuParam = searchParams.get('sku');
    if (skuParam && inventory) {
      const found = inventory.find(p => p.sku === skuParam);
      if (found) setSelectedProduct(found);
    }
  }, [searchParams, inventory]);

  const isLoading = isUserLoading || isLoadingInventory || isLoadingOffers;
  const isAdmin = !!(currentUser && ['superadmin', 'admin', 'gerencia'].includes(currentUser.role));
  const isWarehouse = currentUser?.role === 'deposito';
  const isCommercial = currentUser && ['ventas', 'cliente'].includes(currentUser.role);
  const isStaff = Boolean(currentUser && ['superadmin', 'admin', 'gerencia', 'ventas', 'vendedor', 'deposito'].includes(currentUser.role));
  
  const canCreateProduct = isAdmin;
  const canManageStock = isAdmin || isWarehouse;

  const purchaseOrdersQuery = useMemoFirebase(
    () => (firestore && canManageStock ? query(collection(firestore, 'purchaseOrders'), limit(100)) : null),
    [firestore, canManageStock]
  );
  const { data: purchaseOrders } = useCollection<PurchaseOrder>(purchaseOrdersQuery);

  // CATEGORÍAS, MARCAS Y DISCIPLINAS CANONIZADAS
  const filterOptions = useMemo(() => {
    return extractInventoryFilterOptions(inventory || []);
  }, [inventory]);

  // VALOR MONETARIO DEL INVENTARIO Y ESTADÍSTICAS
  const stats = useMemo(() => {
    if (!inventory) return null;

    let totalValuation = 0;
    let totalUnits = 0;
    let outOfStockCount = 0;

    const lowStockCount = inventory.filter(p => {
        const stockVal = p.stockLevel ?? (p as any).stock ?? 0;
        totalUnits += stockVal;
        totalValuation += stockVal * (p.price || 0);
        if (stockVal <= 0) {
          outOfStockCount++;
          return false;
        }
        return stockVal < 20;
    }).length;

    const needsRestockCount = lowStockCount + outOfStockCount;
    const offersCount = inventory.filter(p => p.activeOfferIds && p.activeOfferIds.length > 0).length;
    const categoriesCount = new Set(inventory.map(p => p.category)).size;
    const sevenDaysAgo = subDays(new Date(), 7);
    const newArrivalsCount = inventory.filter(p => {
        const createdDate = (p.createdAt as Timestamp)?.toDate();
        return createdDate && isAfter(createdDate, sevenDaysAgo);
    }).length;

    return { totalValuation, totalUnits, lowStockCount, outOfStockCount, needsRestockCount, offersCount, categoriesCount, newArrivalsCount };
  }, [inventory]);
  
  const filteredInventory = useMemo(() => {
    if (!inventory) return [];
    let items = inventory;

    if (catalogFilter === 'offers') {
        items = items.filter(p => p.activeOfferIds && p.activeOfferIds.length > 0);
    } else if (catalogFilter === 'new') {
        const sevenDaysAgo = subDays(new Date(), 7);
        items = items.filter(p => {
            const createdDate = (p.createdAt as Timestamp)?.toDate();
            return createdDate && isAfter(createdDate, sevenDaysAgo);
        });
    } else if (catalogFilter === 'active') {
        items = items.filter(p => (p.stockLevel ?? (p as any).stock ?? 0) > 0);
    }

    return filterInventoryProducts(items, {
      category: categoryFilter,
      brand: brandFilter,
      discipline: disciplineFilter,
      stockStatus: stockStatusFilter as InventoryStockFilter,
      searchTerm,
    });
  }, [inventory, searchTerm, stockStatusFilter, catalogFilter, categoryFilter, brandFilter, disciplineFilter]);

  const inventoryPdfMeta = useMemo(
    () =>
      buildInventoryFilterTitle({
        category: categoryFilter,
        brand: brandFilter,
        discipline: disciplineFilter,
        stockStatus: stockStatusFilter as InventoryStockFilter,
        searchTerm,
      }),
    [categoryFilter, brandFilter, disciplineFilter, stockStatusFilter, searchTerm]
  );

  const toggleCatalogFilter = (filter: typeof catalogFilter) => {
      setCatalogFilter(prev => prev === filter ? 'todos' : filter);
  };

  const handleToggleStockFilter = (status: string) => {
      setStockStatusFilter(prev => prev === status ? 'todos' : status);
  };

  const handleClearFilters = (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setStockStatusFilter('todos');
      setCatalogFilter('todos');
      setCategoryFilter('todos');
      setBrandFilter('todos');
      setDisciplineFilter('todos');
      setSearchTerm('');
  };

  const handleExportFullInventoryAuditPdf = async () => {
      if (!inventory || inventory.length === 0 || isGeneratingAuditPdf) return;
      setIsGeneratingAuditPdf(true);
      try {
          const allSortedProducts = filterInventoryProducts(inventory, {
              category: 'todos',
              brand: 'todos',
              discipline: 'todos',
              stockStatus: 'todos',
              searchTerm: '',
              sortBy: 'name_asc',
          });

          let soldByProductId: Record<string, number> | undefined = undefined;
          if (firestore) {
              try {
                  const [ordersSnap, itemsSnap] = await Promise.all([
                      getDocs(query(collection(firestore, 'orders'), limit(1500))),
                      getDocs(collectionGroup(firestore, 'orderItems')),
                  ]);
                  const ordersList = ordersSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
                  const orderItemsList = itemsSnap.docs.map((d) => {
                      const data = d.data() as any;
                      return {
                          orderId: data.orderId || d.ref.parent.parent?.id || '',
                          productId: data.productId || '',
                          quantity: Number(data.quantity || 0),
                      };
                  });
                  soldByProductId = buildSoldUnitsByProductMap(ordersList, orderItemsList);
              } catch {
                  soldByProductId = undefined;
              }
          }

          await generateInventoryReportPDF(
              allSortedProducts,
              companyProfile || undefined,
              'INVENTARIO MAESTRO 100%',
              {
                  subtitle: 'AUDITORÍA COMPLETA DE CATÁLOGO (INCLUYE AGOTADOS EN 0)',
                  bcvDiscount: globalSettings?.defaultBcvDiscount ?? 25,
                  filename: 'Inventario_100_Completo',
                  soldByProductId,
              }
          );
      } finally {
          setIsGeneratingAuditPdf(false);
      }
  };

  if (isUserLoading || !currentUser) return <div className="flex h-screen items-center justify-center"><Loader2 className="animate-spin text-primary h-10 w-10" /></div>;

  return (
    <>
      <TooltipProvider>
        <div className="w-full max-w-full mx-auto flex flex-col gap-6 sm:gap-10 pb-32 px-2 sm:px-6 lg:px-8 animate-in fade-in-50 duration-500">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between px-1">
            <div className="space-y-1">
                <h1 className="terminal-header">
                    {isCommercial ? "Catálogo Pro" : "Catálogo Maestro"}
                </h1>
                <p className="tech-label opacity-60">
                    {isCommercial ? "Explora nuestra red de equipamiento deportivo profesional." : "Gestión táctica de inventario y auditoría de activos."}
                </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                {/* ALTERNADOR DE VISTA MOSAICO / TABLA */}
                <div className="flex bg-slate-100 p-1 rounded-xl gap-1 border border-slate-200">
                  <Button
                    size="sm"
                    variant={viewMode === 'grid' ? 'default' : 'ghost'}
                    onClick={() => setViewMode('grid')}
                    className="h-8 px-3 rounded-lg text-[9px] font-black uppercase tracking-wider"
                  >
                    <LayoutGrid className="h-3.5 w-3.5 mr-1" /> Mosaico
                  </Button>
                  <Button
                    size="sm"
                    variant={viewMode === 'table' ? 'default' : 'ghost'}
                    onClick={() => setViewMode('table')}
                    className="h-8 px-3 rounded-lg text-[9px] font-black uppercase tracking-wider"
                  >
                    <List className="h-3.5 w-3.5 mr-1" /> Tabla
                  </Button>
                  <Button
                    size="sm"
                    variant={viewMode === 'history' ? 'default' : 'ghost'}
                    onClick={() => setViewMode('history')}
                    className="h-8 px-3 rounded-lg text-[9px] font-black uppercase tracking-wider"
                  >
                    <History className="h-3.5 w-3.5 mr-1" /> Trazabilidad Rebajas
                  </Button>
                </div>

                {canManageStock && (
                    <>
                      <Button
                          type="button"
                          onClick={() => setIsRestockModalOpen(true)}
                          className="flex-1 sm:flex-none h-11 px-4 sm:px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black uppercase text-[9px] tracking-widest shadow-md transition-all active:scale-95"
                      >
                          <Flame className="mr-1.5 h-4 w-4" />
                          Plan Reposición (&lt;20)
                      </Button>
                      <Button 
                          type="button"
                          variant="outline" 
                          disabled={!inventory || inventory.length === 0 || isGeneratingAuditPdf}
                          onClick={handleExportFullInventoryAuditPdf} 
                          className="flex-1 sm:flex-none h-11 px-4 sm:px-6 rounded-xl border-slate-200 font-black uppercase text-[9px] tracking-widest shadow-sm bg-white hover:bg-slate-50 transition-all active:scale-95"
                      >
                          {isGeneratingAuditPdf ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
                          PDF 100% ({inventory?.length || 0})
                      </Button>
                    </>
                )}
                {isStaff && (
                    <Button
                        type="button"
                        variant="outline"
                        disabled={!inventory || inventory.length === 0}
                        onClick={() => setIsBarcodeModalOpen(true)}
                        className="flex-1 sm:flex-none h-11 px-4 sm:px-5 rounded-xl border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 font-black uppercase text-[9px] tracking-widest shadow-sm transition-all active:scale-95"
                    >
                        <Barcode className="mr-1.5 h-4 w-4 text-emerald-600" />
                        Etiquetas EAN-13
                    </Button>
                )}
                {canCreateProduct && <NewProductDialog />}
            </div>
          </div>

          <div className="p-5 rounded-[2rem] bg-slate-900 text-white border border-primary/20 flex items-center gap-4 animate-in slide-in-from-top-2 mx-1 shadow-2xl relative overflow-hidden group">
              <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:rotate-12 transition-transform"><Zap className="h-12 w-12 text-primary" /></div>
              <Info className="h-6 w-6 text-primary shrink-0" />
              <div className="space-y-0.5">
                  <p className="text-[10px] font-black uppercase tracking-[0.3em] text-primary">Nota Fiscal Athleticenter</p>
                  <p className="text-[11px] font-medium text-slate-300 uppercase leading-relaxed">
                      Todos los precios representan la <span className="text-white font-black">BASE IMPONIBLE</span>. El IVA (16%) se sumará al reportar pago fiscal.
                  </p>
              </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6 px-1">
              <SummaryCard 
                  title="Valorización Total ($)" 
                  value={`$${(stats?.totalValuation || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`} 
                  subValue={`${stats?.totalUnits || 0} Unidades en Stock`} 
                  icon={DollarSign} 
                  colorClass="bg-emerald-50 text-emerald-500"
                  onClick={() => setCatalogFilter('todos')}
                  isActive={catalogFilter === 'todos' && categoryFilter === 'todos' && brandFilter === 'todos' && disciplineFilter === 'todos'}
              />
              <SummaryCard 
                  title="Oportunidades" 
                  value={stats?.offersCount.toString() || '0'} 
                  subValue="Artículos con Oferta" 
                  icon={Tag} 
                  colorClass="bg-blue-50 text-blue-500"
                  onClick={() => toggleCatalogFilter('offers')}
                  isActive={catalogFilter === 'offers'}
              />
              <SummaryCard 
                  title="Novedades" 
                  value={stats?.newArrivalsCount.toString() || '0'} 
                  subValue="Últimos 7 días" 
                  icon={Sparkles} 
                  colorClass="bg-indigo-50 text-indigo-500"
                  onClick={() => toggleCatalogFilter('new')}
                  isActive={catalogFilter === 'new'}
              />
              <SummaryCard 
                  title="Stock Crítico (<20)" 
                  value={stats?.needsRestockCount.toString() || '0'} 
                  subValue={`${stats?.outOfStockCount || 0} agotados · ${stats?.lowStockCount || 0} < 20 uds`} 
                  icon={AlertTriangle} 
                  colorClass={stats?.needsRestockCount && stats.needsRestockCount > 0 ? "bg-amber-50 text-amber-500" : "bg-slate-50 text-slate-400"}
                  onClick={() => handleToggleStockFilter('needs_restock')}
                  isActive={stockStatusFilter === 'needs_restock'}
                  alert={stats?.needsRestockCount && stats.needsRestockCount > 0}
              />
          </div>
          
          <Card className="terminal-card mx-1">
            <CardHeader className="bg-muted/5 border-b py-4 px-6 sm:px-8">
              <div className="flex justify-between items-center">
                <CardTitle className="text-[10px] font-black uppercase tracking-[0.3em] text-muted-foreground flex items-center gap-2">
                    <Filter className="h-3.5 w-3.5" /> FILTROS OPERATIVOS MULTIDIMENSIONALES
                </CardTitle>
                {(stockStatusFilter !== 'todos' || catalogFilter !== 'todos' || categoryFilter !== 'todos' || brandFilter !== 'todos' || disciplineFilter !== 'todos' || searchTerm) && (
                    <Button type="button" variant="ghost" size="sm" onClick={handleClearFilters} className="text-[9px] font-black uppercase text-primary h-10 px-4 rounded-xl hover:bg-primary/5 transition-all">
                        Limpiar Auditoría <X className="ml-1 h-3 w-3" />
                    </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end">
                 <div className="space-y-1.5">
                    <Label className="tech-label px-1">BÚSQUEDA INTELIGENTE</Label>
                    <div className="relative">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <Input placeholder="Nombre, SKU, Pasillo..." className="w-full h-11 pl-10 rounded-xl bg-slate-50 border-none font-bold text-xs uppercase shadow-inner" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
                    </div>
                </div>

                <div className="space-y-1.5">
                     <Label className="tech-label px-1">RUBRO / CATEGORÍA</Label>
                     <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                        <SelectTrigger className="h-11 rounded-xl bg-slate-50 border-none font-bold uppercase text-xs shadow-inner">
                            <SelectValue placeholder="Todas las Categorías" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="todos" className="font-bold text-xs uppercase">TODAS LAS CATEGORÍAS</SelectItem>
                            {filterOptions.categories.map(cat => (
                                <SelectItem key={cat} value={cat} className="font-bold text-xs uppercase">{cat}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>

                <div className="space-y-1.5">
                     <Label className="tech-label px-1">MARCA</Label>
                     <Select value={brandFilter} onValueChange={setBrandFilter}>
                        <SelectTrigger className="h-11 rounded-xl bg-slate-50 border-none font-bold uppercase text-xs shadow-inner">
                            <SelectValue placeholder="Todas las Marcas" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="todos" className="font-bold text-xs uppercase">TODAS LAS MARCAS</SelectItem>
                            {filterOptions.brands.map(brand => (
                                <SelectItem key={brand} value={brand} className="font-bold text-xs uppercase">{brand}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>

                <div className="space-y-1.5">
                     <Label className="tech-label px-1">DISCIPLINA</Label>
                     <Select value={disciplineFilter} onValueChange={setDisciplineFilter}>
                        <SelectTrigger className="h-11 rounded-xl bg-slate-50 border-none font-bold uppercase text-xs shadow-inner">
                            <SelectValue placeholder="Todas las Disciplinas" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="todos" className="font-bold text-xs uppercase">TODAS LAS DISCIPLINAS</SelectItem>
                            {filterOptions.disciplines.map(disc => (
                                <SelectItem key={disc} value={disc} className="font-bold text-xs uppercase">{disc}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>

                <div className="space-y-1.5">
                     <Label className="tech-label px-1">ESTADO DE EXISTENCIAS</Label>
                     <Select value={stockStatusFilter} onValueChange={setStockStatusFilter}>
                        <SelectTrigger className="h-11 rounded-xl bg-slate-50 border-none font-bold uppercase text-xs shadow-inner">
                            <SelectValue placeholder="Estado de Existencias" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="todos" className="font-bold text-xs uppercase">TODOS LOS PRODUCTOS</SelectItem>
                            <SelectItem value="needs_restock" className="font-bold text-xs uppercase text-rose-600">AGOTADOS Y BAJO STOCK (&lt;20)</SelectItem>
                            <SelectItem value="in_stock" className="font-bold text-xs uppercase">DISPONIBILIDAD TOTAL (≥20)</SelectItem>
                            <SelectItem value="low" className="font-bold text-xs uppercase">REPOSICIÓN NECESARIA (1-19)</SelectItem>
                            <SelectItem value="out" className="font-bold text-xs uppercase">AGOTADOS (0)</SelectItem>
                        </SelectContent>
                    </Select>
                </div>
            </CardContent>
          </Card>
          
          <div className="px-1">
            {isLoading && inventory === null ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-6">
                {Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="h-[280px] w-full rounded-[2.5rem]" />)}
                </div>
            ) : viewMode === 'table' ? (
                <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="border-b border-slate-100 bg-slate-50/50 text-[9px] font-black uppercase tracking-widest text-slate-400">
                                    <th className="p-4">SKU / Producto</th>
                                    <th className="p-4">Categoría</th>
                                    <th className="p-4">Ubicación Depósito</th>
                                    <th className="p-4">Stock Nivel</th>
                                    <th className="p-4">Precio Base ($)</th>
                                    <th className="p-4 text-right">Acción</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {filteredInventory.map(p => {
                                    const stockVal = p.stockLevel ?? (p as any).stock ?? 0;
                                    return (
                                        <tr key={p.id} className="hover:bg-slate-50/60 transition-colors text-xs">
                                            <td className="p-4 font-black uppercase text-slate-900">
                                                <div className="flex items-center gap-3">
                                                    {p.imageUrl ? (
                                                        // eslint-disable-next-line @next/next/no-img-element
                                                        <img src={p.imageUrl} alt={p.name} className="h-10 w-10 rounded-xl object-cover border border-slate-100 shrink-0" />
                                                    ) : (
                                                        <div className="h-10 w-10 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center shrink-0">
                                                            <Boxes className="h-5 w-5" />
                                                        </div>
                                                    )}
                                                    <div>
                                                        <p className="font-black text-slate-900 leading-tight">{p.name}</p>
                                                        <p className="text-[9px] font-mono font-bold text-slate-400">{p.sku}</p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="p-4 font-bold text-slate-600 uppercase text-[10px]">{p.category}</td>
                                            <td className="p-4">
                                                 <Badge variant="outline" className="bg-primary/5 text-primary border-primary/20 text-[8px] font-black uppercase">
                                                     {isStaff ? (
                                                         <><MapPin className="h-2.5 w-2.5 mr-1" /> {p.warehouseLocation || 'S/U'}</>
                                                     ) : (
                                                         'B2B CERTIFICADO'
                                                     )}
                                                 </Badge>
                                             </td>
                                             <td className="p-4">
                                                 <Badge className={cn(
                                                     "text-[8px] font-black uppercase border-none text-white",
                                                     stockVal === 0 ? "bg-rose-600" : stockVal < 20 ? "bg-amber-500" : "bg-emerald-600"
                                                 )}>
                                                     {isStaff 
                                                         ? `${stockVal} UNID.`
                                                         : (stockVal >= 20 ? "DISPONIBLE" : stockVal > 0 ? "ÚLTIMAS UNIDADES" : "SIN STOCK")
                                                     }
                                                 </Badge>
                                             </td>
                                            <td className="p-4 font-black text-slate-900">${(p.price || 0).toFixed(2)}</td>
                                            <td className="p-4 text-right">
                                                <Button size="sm" variant="ghost" onClick={() => setSelectedProduct(p)} className="h-8 px-3 rounded-lg text-slate-400 hover:text-primary">
                                                    <Eye className="h-4 w-4" />
                                                </Button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            ) : viewMode === 'history' ? (
                <div className="bg-white rounded-[2.5rem] p-6 shadow-xl border border-slate-100 space-y-4">
                    <div className="flex items-center justify-between border-b pb-4">
                        <div>
                            <h3 className="text-sm font-black text-slate-900 uppercase tracking-tight flex items-center gap-2">
                                <History className="h-4 w-4 text-primary" /> Libro Contable de Rebajas de Inventario
                            </h3>
                            <p className="text-[10px] text-slate-500 font-bold uppercase">Auditoría inmutable de salidas de mercancía vinculadas a facturas y vendedores</p>
                        </div>
                        <Badge variant="outline" className="bg-primary/5 text-primary border-primary/20 text-[9px] font-black uppercase">
                            {stockMovements?.length || 0} Movimientos Registrados
                        </Badge>
                    </div>

                    {isLoadingMovements ? (
                        <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
                    ) : !stockMovements || stockMovements.length === 0 ? (
                        <div className="text-center py-12 text-slate-400 font-bold text-xs">
                            No hay movimientos de inventario registrados aún.
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs border-collapse">
                                <thead>
                                    <tr className="border-b border-slate-200 bg-slate-50/50 text-[9px] font-black uppercase text-slate-500">
                                        <th className="p-3.5">Fecha y Hora</th>
                                        <th className="p-3.5">N° Factura / Orden</th>
                                        <th className="p-3.5">Vendedor Responsable</th>
                                        <th className="p-3.5">Producto & SKU</th>
                                        <th className="p-3.5 text-center">Unidades Rebajadas</th>
                                        <th className="p-3.5 text-right">Costo COGS ($)</th>
                                        <th className="p-3.5 text-right">Valoración Venta ($)</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {stockMovements.map((mov) => {
                                        const dateObj = mov.timestamp?.toDate ? mov.timestamp.toDate() : new Date(mov.timestamp || 0);
                                        return (
                                            <tr key={mov.id} className="hover:bg-slate-50/80 transition-colors font-medium text-slate-700">
                                                <td className="p-3.5 text-[10px] font-mono text-slate-500">
                                                    {dateObj && !isNaN(dateObj.getTime()) ? format(dateObj, 'dd/MM/yyyy HH:mm') : 'Reciente'}
                                                </td>
                                                <td className="p-3.5">
                                                    <Badge variant="outline" className="font-mono text-[9px] font-black text-slate-800 bg-slate-100 border-slate-300">
                                                        {mov.invoiceNumber || `#${(mov.orderId || '').substring(0, 8).toUpperCase()}`}
                                                    </Badge>
                                                </td>
                                                <td className="p-3.5 font-bold text-slate-800 text-[10px]">
                                                    {mov.salespersonName || 'Directo'}
                                                </td>
                                                <td className="p-3.5">
                                                    <div>
                                                        <p className="font-black text-slate-900 text-[11px]">{mov.productName}</p>
                                                        <p className="text-[9px] font-mono text-slate-400">{mov.sku}</p>
                                                    </div>
                                                </td>
                                                <td className="p-3.5 text-center font-black text-rose-600">
                                                    {mov.quantity} UNID.
                                                </td>
                                                <td className="p-3.5 text-right font-mono font-bold text-slate-600">
                                                    ${(mov.totalCostImpactUSD || 0).toFixed(2)}
                                                </td>
                                                <td className="p-3.5 text-right font-mono font-black text-slate-900">
                                                    ${(mov.totalValuationImpactUSD || 0).toFixed(2)}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            ) : (
                <div className="space-y-10">
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-6">
                        {filteredInventory.map(product => (
                            <ProductCard 
                                key={product.id} 
                                product={product} 
                                onSelect={setSelectedProduct} 
                                bcvDiscount={globalSettings?.defaultBcvDiscount} 
                                quantityInCart={0}
                            />
                        ))}
                    </div>
                </div>
            )}
          </div>
        </div>
      </TooltipProvider>

      <ProductDetailsSheet 
        product={selectedProduct} 
        allOffers={allOffers || []} 
        isOpen={!!selectedProduct} 
        onOpenChange={(open) => !open && setSelectedProduct(null)} 
        canManageInventory={!!canManageStock} 
        canDelete={isAdmin} 
        onDelete={(product) => { 
            setSelectedProduct(null); 
            setProductToDelete(product); 
        }} 
      />
      <DeleteProductDialog product={productToDelete} isOpen={!!productToDelete} onOpenChange={(open) => !open && setProductToDelete(null)} />
      {canManageStock && (
        <RestockPriorityReportModal
          isOpen={isRestockModalOpen}
          onOpenChange={setIsRestockModalOpen}
          products={inventory || []}
          purchaseOrders={purchaseOrders || []}
          companyProfile={companyProfile || undefined}
        />
      )}
      {isStaff && (
        <BarcodeLabelPrintModal
          isOpen={isBarcodeModalOpen}
          onOpenChange={setIsBarcodeModalOpen}
          products={inventory || []}
          initialCategory={categoryFilter !== 'todos' ? categoryFilter : 'BICICLETAS'}
        />
      )}
    </>
  );
}

export default function InventoryPage() {
    return (
        <Suspense fallback={<div className="flex h-screen items-center justify-center"><Loader2 className="animate-spin text-primary h-10 w-10" /></div>}>
            <InventoryContent />
        </Suspense>
    );
}