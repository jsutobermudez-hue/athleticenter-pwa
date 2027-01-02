'use client';

import React, { createContext, useContext, useEffect, useState, useMemo } from 'react';
import { collection, onSnapshot, query, orderBy, getDocs } from 'firebase/firestore';
import { useFirebase, useUser } from './context';
import type { Product } from '../lib/definitions';

interface CatalogContextState {
  products: Product[];
  isLoading: boolean;
  categories: string[];
  brands: string[];
  disciplines: string[];
}

const CatalogContext = createContext<CatalogContextState | undefined>(undefined);

function normalizeCatalogProduct(id: string, raw: Record<string, unknown>): Product | null {
  const rawName = typeof raw.name === 'string' ? raw.name.trim() : '';
  const rawSku = typeof raw.sku === 'string' ? raw.sku.trim() : '';

  if (!rawName && !rawSku) {
    console.warn('[CatalogProvider] Ignoring incomplete product document:', id);
    return null;
  }

  return {
    ...(raw as unknown as Product),
    id,
    name: rawName || rawSku || id,
    sku: rawSku || id,
    category: typeof raw.category === 'string' ? raw.category : '',
    brand: typeof raw.brand === 'string' ? raw.brand : '',
    discipline: typeof raw.discipline === 'string' ? raw.discipline : '',
    price: Number(raw.price ?? 0),
    stockLevel: Number(raw.stockLevel ?? raw.stock ?? 0),
  };
}

export function CatalogProvider({ children }: { children: React.ReactNode }) {
  const { firestore } = useFirebase();
  const { user } = useUser();
  const [products, setProducts] = useState<Product[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!firestore || !user) {
      setProducts([]);
      setIsLoading(false);
      return;
    }

    let isMounted = true;
    let hasResolved = false;

    setIsLoading(true);
    const q = collection(firestore, 'products');

    const applySnapshot = (snapshot: { forEach: (cb: (doc: { id: string; data: () => unknown }) => void) => void }) => {
      if (!isMounted) return;
      hasResolved = true;
      const list: Product[] = [];
      snapshot.forEach((doc) => {
        const normalized = normalizeCatalogProduct(doc.id, doc.data() as Record<string, unknown>);
        if (normalized) list.push(normalized);
      });
      // Sort by SKU in memory to avoid query indexing errors in Firestore
      list.sort((a, b) => String(a.sku || '').localeCompare(String(b.sku || '')));
      setProducts(list);
      setIsLoading(false);
    };

    const slowStreamTimer = setTimeout(async () => {
      if (hasResolved || !isMounted) return;
      try {
        const snapshot = await getDocs(q);
        if (!hasResolved && isMounted) {
          applySnapshot(snapshot);
        }
      } catch {
        // Ignorado aquí; el handler de error o el hardUnlockTimer liberará isLoading
      }
    }, 1800);

    const hardUnlockTimer = setTimeout(() => {
      if (!hasResolved && isMounted) {
        setIsLoading(false);
      }
    }, 4000);
    
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        applySnapshot(snapshot);
      },
      async (error) => {
        console.warn("[CatalogProvider] onSnapshot failed. Trying fallback getDocs...", error);
        try {
          const snapshot = await getDocs(q);
          applySnapshot(snapshot);
        } catch (fallbackError) {
          console.error("Error in getDocs fallback for catalog:", fallbackError);
          if (isMounted) {
            hasResolved = true;
            setIsLoading(false);
          }
        }
      }
    );

    return () => {
      isMounted = false;
      clearTimeout(slowStreamTimer);
      clearTimeout(hardUnlockTimer);
      unsubscribe();
    };
  }, [firestore, user]);

  const categories = useMemo(() => {
    const set = new Set(products.map(p => p.category?.trim()).filter(Boolean));
    return Array.from(set).sort() as string[];
  }, [products]);

  const brands = useMemo(() => {
    const set = new Set(products.map(p => p.brand?.trim()).filter(Boolean));
    return Array.from(set).sort() as string[];
  }, [products]);

  const disciplines = useMemo(() => {
    const set = new Set(products.map(p => p.discipline?.trim()).filter(Boolean));
    return Array.from(set).sort() as string[];
  }, [products]);

  const value = useMemo(() => ({
    products,
    isLoading,
    categories,
    brands,
    disciplines
  }), [products, isLoading, categories, brands, disciplines]);

  return (
    <CatalogContext.Provider value={value}>
      {children}
    </CatalogContext.Provider>
  );
}

export function useCatalog() {
  const context = useContext(CatalogContext);
  if (context === undefined) {
    throw new Error('useCatalog debe ser usado dentro de CatalogProvider');
  }
  return context;
}
