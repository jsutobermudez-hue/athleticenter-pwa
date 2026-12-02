'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Barcode,
  Download,
  FileSpreadsheet,
  ImageDown,
  Loader2,
  Printer,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { useFirestore, useUser } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import type { Product } from '@/lib/definitions';
import {
  generateUniqueEan13,
  isValidEan13,
  renderEan13LabelToPngDataUrl,
  renderEan13Svg,
  sanitizeEanInput,
} from '@/lib/ean13';
import {
  generateBarcodeLabelsPDF,
  LABEL_SIZE_PRESETS,
} from '@/lib/barcode-label-pdf';
import { canonicalizeCategory, getProductStock } from '@/lib/inventory-filter';

interface BarcodeLabelPrintModalProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  products: Product[];
  initialCategory?: string;
  initialProductId?: string;
  orderContext?: {
    orderId: string;
    customerName: string;
    quantitiesByProductId: Record<string, number>;
    defaultMultiplier?: 1 | 2;
  };
}

export function BarcodeLabelPrintModal({
  isOpen,
  onOpenChange,
  products,
  initialCategory,
  initialProductId,
  orderContext,
}: BarcodeLabelPrintModalProps) {
  const firestore = useFirestore();
  const { profile: currentUser } = useUser();
  const { toast } = useToast();

  const canAssignCodes = Boolean(
    currentUser && ['superadmin', 'admin', 'gerencia', 'deposito', 'ventas'].includes(currentUser.role)
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    (products || []).forEach((p) => {
      const cat = canonicalizeCategory(p.category);
      if (cat) set.add(cat);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [products]);

  const [categoryFilter, setCategoryFilter] = useState<string>('BICICLETAS');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [presetId, setPresetId] = useState<string>('1.5x1');
  const [widthMm, setWidthMm] = useState<number>(38.1);
  const [heightMm, setHeightMm] = useState<number>(25.4);
  const [showBrandHeader, setShowBrandHeader] = useState<boolean>(true);
  const [copiesMap, setCopiesMap] = useState<Record<string, number>>({});
  const [isAssigning, setIsAssigning] = useState<boolean>(false);

  // Inicializar filtro al abrir
  useEffect(() => {
    if (!isOpen) return;
    if (orderContext) {
      setCategoryFilter('todos');
      const mult = orderContext.defaultMultiplier || 2;
      const next: Record<string, number> = {};
      (products || []).forEach((p) => {
        const key = p.id || p.sku;
        const qty = orderContext.quantitiesByProductId[key] || 0;
        if (p.id && p.ean && isValidEan13(p.ean) && qty > 0) {
          next[p.id] = Math.min(500, qty * mult);
        }
      });
      setCopiesMap(next);
    } else if (initialCategory && initialCategory !== 'todos') {
      setCategoryFilter(initialCategory);
    } else if (categories.includes('BICICLETAS')) {
      setCategoryFilter('BICICLETAS');
    } else {
      setCategoryFilter('todos');
    }
    setSearchTerm('');

    if (!orderContext && initialProductId) {
      setCopiesMap({ [initialProductId]: 1 });
    }
  }, [isOpen, initialCategory, initialProductId, categories, orderContext, products]);

  const filteredProducts = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return (products || [])
      .filter((p) => {
        if (categoryFilter !== 'todos') {
          if (canonicalizeCategory(p.category) !== categoryFilter) return false;
        }
        if (term) {
          const hay = `${p.name || ''} ${p.sku || ''} ${p.ean || ''} ${p.brand || ''}`.toLowerCase();
          if (!hay.includes(term)) return false;
        }
        return true;
      })
      .sort((a, b) => String(a.sku || '').localeCompare(String(b.sku || ''), 'es'));
  }, [products, categoryFilter, searchTerm]);

  // Autoseleccionar 1 copia c/u al cambiar a categoría filtrada si copiesMap está vacío
  useEffect(() => {
    if (!isOpen || initialProductId || orderContext) return;
    const next: Record<string, number> = {};
    filteredProducts.forEach((p) => {
      if (p.id && p.ean && isValidEan13(p.ean)) {
        next[p.id] = 1;
      }
    });
    setCopiesMap(next);
  }, [isOpen, categoryFilter, initialProductId, orderContext, filteredProducts.length]);

  const missingEanProducts = useMemo(
    () => filteredProducts.filter((p) => !p.ean || !isValidEan13(p.ean)),
    [filteredProducts]
  );

  const handlePresetChange = (id: string) => {
    setPresetId(id);
    const found = LABEL_SIZE_PRESETS.find((pr) => pr.id === id);
    if (found) {
      setWidthMm(found.widthMm);
      setHeightMm(found.heightMm);
    }
  };

  const handleAssignMissingEans = async () => {
    if (!firestore || !canAssignCodes) return;
    if (missingEanProducts.length === 0) {
      toast({ title: 'Todos tienen EAN-13 válido', description: 'No faltan códigos en esta vista.' });
      return;
    }

    setIsAssigning(true);
    try {
      const used = new Set<string>();
      (products || []).forEach((p) => {
        const clean = sanitizeEanInput(p.ean || '');
        if (clean.length === 13) used.add(clean);
      });

      const batch = writeBatch(firestore);
      const nextCopies = { ...copiesMap };
      let updatedCount = 0;

      for (const p of missingEanProducts) {
        if (!p.id) continue;
        const nextEan = generateUniqueEan13(used);
        used.add(nextEan);
        batch.update(doc(firestore, 'products', p.id), {
          ean: nextEan,
          updatedAt: serverTimestamp(),
        });
        nextCopies[p.id] = nextCopies[p.id] ?? 1;
        updatedCount++;
      }

      await batch.commit();
      setCopiesMap(nextCopies);

      toast({
        title: `⚡ ${updatedCount} Códigos EAN-13 Asignados`,
        description: 'Todos quedaron guardados permanentemente en el catálogo y listos para imprimir.',
      });
    } catch (err: any) {
      console.error('[BarcodeLabelPrintModal] Error assigning EANs:', err);
      toast({
        variant: 'destructive',
        title: 'Error al asignar EAN-13',
        description: err?.message || 'Verifica permisos de inventario.',
      });
    } finally {
      setIsAssigning(false);
    }
  };

  const setCopies = (productId: string, qty: number) => {
    const safe = Math.max(0, Math.min(500, Math.floor(Number(qty) || 0)));
    setCopiesMap((prev) => ({ ...prev, [productId]: safe }));
  };

  const applyOneEach = () => {
    const next: Record<string, number> = { ...copiesMap };
    filteredProducts.forEach((p) => {
      if (p.id && p.ean && isValidEan13(p.ean)) next[p.id] = 1;
    });
    setCopiesMap(next);
  };

  const applyStockCopies = () => {
    const next: Record<string, number> = { ...copiesMap };
    filteredProducts.forEach((p) => {
      if (p.id && p.ean && isValidEan13(p.ean)) {
        next[p.id] = Math.max(0, getProductStock(p));
      }
    });
    setCopiesMap(next);
  };

  const clearCopies = () => setCopiesMap({});

  const selectedLabelItems = useMemo(() => {
    return filteredProducts
      .filter((p) => p.id && p.ean && isValidEan13(p.ean) && (copiesMap[p.id] || 0) > 0)
      .map((p) => ({
        id: p.id!,
        name: p.name,
        sku: p.sku,
        ean: sanitizeEanInput(p.ean!),
        copies: copiesMap[p.id!] || 0,
      }));
  }, [filteredProducts, copiesMap]);

  const totalLabelsCount = useMemo(
    () => selectedLabelItems.reduce((sum, it) => sum + it.copies, 0),
    [selectedLabelItems]
  );

  const previewProduct = useMemo(() => {
    return (
      selectedLabelItems[0] ||
      filteredProducts.find((p) => p.ean && isValidEan13(p.ean)) ||
      null
    );
  }, [selectedLabelItems, filteredProducts]);

  const previewSvg = useMemo(() => {
    if (!previewProduct?.ean || !isValidEan13(previewProduct.ean)) return '';
    return renderEan13Svg(previewProduct.ean, { width: 226, height: 74, showText: true });
  }, [previewProduct]);

  const handleGeneratePdf = (mode: 'print' | 'download') => {
    if (selectedLabelItems.length === 0) {
      toast({
        variant: 'destructive',
        title: 'Sin etiquetas seleccionadas',
        description: 'Asigna al menos 1 copia a un producto con código EAN-13 válido.',
      });
      return;
    }

    try {
      generateBarcodeLabelsPDF(selectedLabelItems, {
        widthMm,
        heightMm,
        showBrandHeader,
        mode,
      });
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Error generando etiquetas',
        description: err?.message || 'No se pudo generar el PDF.',
      });
    }
  };

  const handleDownloadPng = (p: Product) => {
    if (!p.ean || !isValidEan13(p.ean)) return;
    const dataUrl = renderEan13LabelToPngDataUrl({
      name: p.name,
      sku: p.sku,
      ean: p.ean,
      widthMm,
      heightMm,
      showBrandHeader,
    });
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `Etiqueta_${p.sku}_${p.ean}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleExportCsv = () => {
    const validRows = filteredProducts.filter((p) => p.ean && isValidEan13(p.ean));
    if (validRows.length === 0) {
      toast({
        variant: 'destructive',
        title: 'Sin códigos EAN-13',
        description: 'Primero genera los códigos EAN-13 para exportar el listado.',
      });
      return;
    }
    const headers = ['SKU', 'Producto', 'Marca', 'Categoria', 'Existencias', 'Codigo_EAN13'];
    const csvRows = validRows.map((p) => [
      `"${String(p.sku || '').replace(/"/g, '""')}"`,
      `"${String(p.name || '').replace(/"/g, '""')}"`,
      `"${String(p.brand || '').replace(/"/g, '""')}"`,
      `"${canonicalizeCategory(p.category).replace(/"/g, '""')}"`,
      String(getProductStock(p)),
      `="${sanitizeEanInput(p.ean || '')}"`,
    ]);
    const csvContent = '\uFEFF' + [headers.join(','), ...csvRows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Codigos_EAN13_${categoryFilter}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[96vw] sm:max-w-5xl p-0 overflow-hidden rounded-2xl sm:rounded-[2.5rem] border-none shadow-2xl flex flex-col h-[92dvh] max-h-[92dvh]">
        <DialogHeader className="p-5 sm:p-7 bg-slate-900 text-white shrink-0">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="p-3 rounded-2xl bg-emerald-500/20 text-emerald-400 shrink-0">
                <Barcode className="h-6 w-6" />
              </div>
              <div className="text-left min-w-0">
                <DialogTitle className="text-lg sm:text-2xl font-black uppercase tracking-tight leading-none truncate">
                  Impresor de Etiquetas EAN-13
                </DialogTitle>
                <DialogDescription className="text-slate-400 font-medium mt-1 uppercase text-[9px] sm:text-[10px] tracking-widest truncate">
                  Formato térmico exacto {widthMm} × {heightMm} mm ({presetId === '1.5x1' ? '1.5" × 1"' : 'Personalizado'}) • Bluetooth / USB
                </DialogDescription>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="text-white/50 hover:text-white transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </DialogHeader>

        <ScrollArea className="flex-1 min-h-0 bg-white">
          <div className="p-5 sm:p-7 space-y-6">
            {orderContext && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-emerald-950">
                  <span className="font-black uppercase block">
                    Pedido #{orderContext.orderId.substring(0, 12)} — {orderContext.customerName}
                  </span>
                  <span className="text-[11px] font-medium text-emerald-800">
                    Cantidades calculadas según el pedido. Elige 1× o 2× etiquetas por cada bicicleta.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {[1, 2].map((mult) => (
                    <Button
                      key={mult}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const next: Record<string, number> = {};
                        (products || []).forEach((p) => {
                          const key = p.id || p.sku;
                          const qty = orderContext.quantitiesByProductId[key] || 0;
                          if (p.id && p.ean && isValidEan13(p.ean) && qty > 0) {
                            next[p.id] = Math.min(500, qty * mult);
                          }
                        });
                        setCopiesMap(next);
                      }}
                      className="h-8 px-3 rounded-xl border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-600 hover:text-white font-black text-[9px] uppercase"
                    >
                      {mult}× por unidad
                    </Button>
                  ))}
                </div>
              </div>
            )}
            {/* CONFIGURACIÓN DE ETIQUETA + PREVIEW */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              <div className="lg:col-span-7 p-4 sm:p-5 rounded-2xl bg-slate-50 border border-slate-100 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2 space-y-1.5">
                    <Label className="text-[9px] font-black uppercase tracking-widest text-slate-500">
                      Medida de Etiqueta Térmica
                    </Label>
                    <Select value={presetId} onValueChange={handlePresetChange}>
                      <SelectTrigger className="h-10 rounded-xl bg-white border-slate-200 font-bold text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {LABEL_SIZE_PRESETS.map((pr) => (
                          <SelectItem key={pr.id} value={pr.id} className="text-xs font-bold">
                            {pr.label}
                          </SelectItem>
                        ))}
                        <SelectItem value="custom" className="text-xs font-bold">
                          Medida personalizada (mm)
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1.5">
                      <Label className="text-[9px] font-black uppercase text-slate-500">Ancho mm</Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={widthMm}
                        onChange={(e) => {
                          setPresetId('custom');
                          setWidthMm(Math.max(20, Number(e.target.value) || 38.1));
                        }}
                        className="h-10 rounded-xl bg-white border-slate-200 font-bold text-xs text-center"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-[9px] font-black uppercase text-slate-500">Alto mm</Label>
                      <Input
                        type="number"
                        step="0.1"
                        value={heightMm}
                        onChange={(e) => {
                          setPresetId('custom');
                          setHeightMm(Math.max(15, Number(e.target.value) || 25.4));
                        }}
                        className="h-10 rounded-xl bg-white border-slate-200 font-bold text-xs text-center"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="flex items-center gap-2.5 text-xs font-bold text-slate-700 cursor-pointer">
                    <Switch checked={showBrandHeader} onCheckedChange={setShowBrandHeader} />
                    Incluir encabezado ATHLETICENTER PRO
                  </label>
                  <span className="text-[10px] font-bold text-slate-500">
                    En Windows elige papel <strong>{widthMm}×{heightMm} mm</strong> sin márgenes.
                  </span>
                </div>
              </div>

              {/* VISTA PREVIA EN VIVO */}
              <div className="lg:col-span-5 p-4 rounded-2xl bg-slate-900 text-white flex flex-col items-center justify-center gap-2">
                <span className="text-[9px] font-black uppercase tracking-widest text-emerald-400">
                  Vista Previa ({widthMm} × {heightMm} mm)
                </span>
                {previewProduct && previewSvg ? (
                  <div
                    className="bg-white text-slate-900 rounded-lg shadow-lg p-2.5 flex flex-col items-center justify-between border border-slate-300"
                    style={{
                      width: '235px',
                      minHeight: `${Math.round((235 * heightMm) / widthMm)}px`,
                    }}
                  >
                    {showBrandHeader && (
                      <span className="text-[8px] font-black uppercase tracking-wider text-slate-500 leading-none">
                        ATHLETICENTER PRO
                      </span>
                    )}
                    <span className="text-[10px] font-black uppercase text-center leading-tight line-clamp-1">
                      {previewProduct.name}
                    </span>
                    <span className="text-[8px] font-mono font-bold text-slate-700 leading-none">
                      SKU: {previewProduct.sku}
                    </span>
                    <div
                      className="w-full max-w-[215px] h-[64px]"
                      dangerouslySetInnerHTML={{ __html: previewSvg }}
                    />
                  </div>
                ) : (
                  <p className="text-xs text-slate-400 text-center py-6">
                    Asigna o selecciona al menos un producto con EAN-13 para previsualizar.
                  </p>
                )}
              </div>
            </div>

            {/* FILTROS + ASIGNACIÓN EN LOTE */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-100">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger className="h-10 w-48 rounded-xl bg-white border-slate-200 font-black text-[10px] uppercase">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos" className="text-xs font-bold uppercase">
                      TODAS LAS CATEGORÍAS
                    </SelectItem>
                    {categories.map((cat) => (
                      <SelectItem key={cat} value={cat} className="text-xs font-bold uppercase">
                        {cat}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <div className="relative flex-1 min-w-[180px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <Input
                    placeholder="Buscar producto, SKU o EAN-13..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="h-10 pl-9 rounded-xl bg-white border-slate-200 text-xs font-bold"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canAssignCodes && missingEanProducts.length > 0 && (
                  <Button
                    type="button"
                    onClick={handleAssignMissingEans}
                    disabled={isAssigning}
                    className="h-10 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black uppercase text-[9px] tracking-wider"
                  >
                    {isAssigning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 mr-1.5" />
                    )}
                    Generar EAN-13 a {missingEanProducts.length} faltantes
                  </Button>
                )}
                <Button type="button" variant="outline" size="sm" onClick={applyOneEach} className="h-10 rounded-xl text-[9px] font-black uppercase">
                  1 c/u
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={applyStockCopies} className="h-10 rounded-xl text-[9px] font-black uppercase">
                  Igual al Stock
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={clearCopies} className="h-10 rounded-xl text-[9px] font-black uppercase text-slate-500">
                  Limpiar
                </Button>
              </div>
            </div>

            {/* TABLA DE PRODUCTOS Y COPIAS */}
            <div className="rounded-2xl border border-slate-200 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-900 text-white text-[9px] uppercase">
                  <tr>
                    <th className="py-3 px-4 text-left font-black">SKU</th>
                    <th className="py-3 px-3 text-left font-black">Producto</th>
                    <th className="py-3 px-3 text-center font-black">Stock</th>
                    <th className="py-3 px-3 text-center font-black">Código EAN-13</th>
                    <th className="py-3 px-3 text-center font-black">Copias</th>
                    <th className="py-3 px-4 text-center font-black">Móvil</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredProducts.map((p) => {
                    const hasValidEan = Boolean(p.ean && isValidEan13(p.ean));
                    const copies = (p.id && copiesMap[p.id]) || 0;
                    const stock = getProductStock(p);
                    return (
                      <tr key={p.id || p.sku} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono font-black text-primary whitespace-nowrap">
                          {p.sku}
                        </td>
                        <td className="py-2.5 px-3 font-bold uppercase text-slate-800 max-w-[260px] truncate">
                          {p.name}
                        </td>
                        <td className="py-2.5 px-3 text-center font-black text-slate-700">{stock}</td>
                        <td className="py-2.5 px-3 text-center font-mono">
                          {hasValidEan ? (
                            <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 font-mono text-[10px]">
                              {p.ean}
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[9px] font-bold text-amber-600 border-amber-300">
                              Sin EAN-13
                            </Badge>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <Input
                            type="number"
                            min={0}
                            max={500}
                            disabled={!hasValidEan || !p.id}
                            value={copies}
                            onChange={(e) => p.id && setCopies(p.id, Number(e.target.value))}
                            className={cn(
                              'h-8 w-20 mx-auto text-center font-black text-xs rounded-lg',
                              copies > 0 && 'border-emerald-500 bg-emerald-50/50'
                            )}
                          />
                        </td>
                        <td className="py-2.5 px-4 text-center">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={!hasValidEan}
                            onClick={() => handleDownloadPng(p)}
                            className="h-8 px-2.5 rounded-lg text-[9px] font-black uppercase text-slate-600 hover:text-primary"
                            title="Descargar etiqueta PNG 300 DPI para app Bluetooth del teléfono"
                          >
                            <ImageDown className="h-3.5 w-3.5 mr-1" /> PNG
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </ScrollArea>

        <DialogFooter className="p-4 sm:p-6 bg-slate-50 border-t flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={handleExportCsv}
            className="h-11 px-4 rounded-xl font-black uppercase text-[10px] border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
          >
            <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Excel / CSV para Cliente
          </Button>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              disabled={totalLabelsCount === 0}
              onClick={() => handleGeneratePdf('download')}
              className="h-11 px-4 rounded-xl font-black uppercase text-[10px]"
            >
              <Download className="h-4 w-4 mr-1.5" /> Descargar PDF ({totalLabelsCount})
            </Button>
            <Button
              type="button"
              disabled={totalLabelsCount === 0}
              onClick={() => handleGeneratePdf('print')}
              className="h-11 px-6 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black uppercase text-[10px] tracking-wider shadow-lg"
            >
              <Printer className="h-4 w-4 mr-2 text-emerald-400" /> Imprimir Térmica ({totalLabelsCount})
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
