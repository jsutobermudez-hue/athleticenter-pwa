
'use client';

import { collection, writeBatch, doc, serverTimestamp, type Firestore, query, where, limit, getDocs } from 'firebase/firestore';
import type { User, NotificationCategory } from './definitions';

interface NotificationParams {
  title: string;
  message: string;
  category: NotificationCategory;
  link?: string;
  imageUrl?: string;
  initiatorId: string;
  userIds?: (string | undefined)[];
  roles?: User['role'][];
  broadcast?: boolean;
  salespersonId?: string;
  customerId?: string;
  skipWhatsApp?: boolean;
  allowClientBroadcast?: boolean;
}

const INTERNAL_STAFF_ROLES: User['role'][] = ['admin', 'gerencia', 'superadmin', 'ventas', 'deposito'];

/**
 * Resuelve los roles destinatarios bloqueando por defecto cualquier broadcast o lista de roles
 * que incluya 'cliente', salvo que el llamador indique explícitamente allowClientBroadcast: true.
 */
export function resolveNotificationRoles(params: {
  broadcast?: boolean;
  roles?: User['role'][];
  allowClientBroadcast?: boolean;
}): User['role'][] {
  const { broadcast = false, roles = [], allowClientBroadcast = false } = params;
  if (broadcast) {
    return allowClientBroadcast ? [...INTERNAL_STAFF_ROLES, 'cliente'] : [...INTERNAL_STAFF_ROLES];
  }
  if (!roles || roles.length === 0) return [];
  return allowClientBroadcast ? [...roles] : roles.filter((r) => r !== 'cliente');
}

/**
 * MOTOR DE NOTIFICACIONES v300.0.0
 * Resiliente y Completo: Garantiza que el Superadministrador reciba una notificación
 * por TODAS las acciones realizadas en la app por cualquier usuario, y que cada rol
 * (vendedor, cliente, depósito, gerencia) reciba los avisos correspondientes.
 */
export async function createAppNotifications(
  firestore: Firestore,
  params: NotificationParams
): Promise<void> {
  const { 
    title, 
    message, 
    category, 
    link, 
    imageUrl,
    initiatorId, 
    userIds = [], 
    roles = [], 
    broadcast = false,
    salespersonId,
    customerId,
    allowClientBroadcast = false
  } = params;

  const targetUserIds = new Set<string>();
  const superadminIds = new Set<string>();
  
  try {
    const userRef = collection(firestore, 'users');
    
    // 1. GARANTÍA SUPERADMINISTRADOR: Descubrir e incluir siempre a todos los superadministradores
    try {
      const sq = query(userRef, where('role', '==', 'superadmin'), limit(20));
      const sSnap = await getDocs(sq);
      sSnap.forEach(d => {
        targetUserIds.add(d.id);
        superadminIds.add(d.id);
      });
    } catch (err) {
      console.warn("[Notifications] Error al buscar superadministradores:", err);
    }

    const resolvedRoles = resolveNotificationRoles({ broadcast, roles, allowClientBroadcast });
    if (resolvedRoles.length > 0) {
      const q = query(userRef, where('role', 'in', resolvedRoles), limit(500));
      const snap = await getDocs(q);
      snap.forEach(d => targetUserIds.add(d.id));
    }

    // 2. Destinatarios explícitos (Vendedores, Clientes, etc.)
    userIds.forEach(id => { if (id) targetUserIds.add(id); });
    if (salespersonId) targetUserIds.add(salespersonId);

    // 3. Resolución automática de usuarios del Cliente
    if (customerId) {
      targetUserIds.add(customerId);
      try {
        const cq = query(userRef, where('associatedCustomerId', '==', customerId), limit(20));
        const cSnap = await getDocs(cq);
        cSnap.forEach(d => targetUserIds.add(d.id));
      } catch (err) {
        console.warn("[Notifications] Error al asociar usuarios de cliente:", err);
      }
    }
  } catch (e) {
    console.warn("[Notifications] Error en descubrimiento de usuarios:", e);
  }

  // 4. Filtrado del iniciador: Se elimina el iniciador ÚNICAMENTE si no es Superadministrador.
  // Los superadministradores conservan siempre la notificación en su bandeja para fines de auditoría completa.
  if (initiatorId && !superadminIds.has(initiatorId)) {
    targetUserIds.delete(initiatorId);
  }

  const finalTargetIds = Array.from(targetUserIds);
  if (finalTargetIds.length === 0) return;

  const batch = writeBatch(firestore);
  const timestamp = serverTimestamp();

  finalTargetIds.forEach(userId => {
    const inboxRef = doc(collection(firestore, `users/${userId}/notifications`));
    batch.set(inboxRef, { 
      title, 
      message, 
      category, 
      link: link || '#', 
      isRead: false, 
      createdAt: timestamp, 
      userId 
    });
  });

  try {
    await batch.commit();

    // 1. DISPARAR NOTIFICACIONES PUSH NATIVAS WEBPUSH (SEGUNDO PLANO)
    try {
      const pushPayload = { title, body: message, url: link || '#', imageUrl };
      if (typeof window === 'undefined') {
        // Servidor (agentes/crons): envío directo, ya autenticado como agente.
        const { sendPushNotification } = await import('@/lib/web-push-server');
        await Promise.all(finalTargetIds.slice(0, 200).map(uid => sendPushNotification(firestore, uid, pushPayload)));
      } else {
        const [{ triggerPushNotificationAction }, { getCurrentIdToken }] = await Promise.all([
          import('@/app/actions'),
          import('@/lib/auth-fetch'),
        ]);
        await triggerPushNotificationAction(finalTargetIds, pushPayload, (await getCurrentIdToken()) || undefined);
      }
    } catch (pushErr) {
      console.warn("[Notifications] Error al invocar la acción de envío push:", pushErr);
    }

    // 2. DISPARAR NOTIFICACIÓN OMNICANAL AUTOMÁTICA POR WHATSAPP EN SEGUNDO PLANO
    if (!params.skipWhatsApp) {
      try {
        const { dispatchUniversalWhatsApp } = await import('./whatsapp-universal');
        const { internalNoticeMessage } = await import('./whatsapp-templates');
        // Buscar teléfonos de los usuarios destinatarios o cliente
        const { getDoc } = await import('firebase/firestore');
        const userSnaps = await Promise.all(finalTargetIds.map(id => getDoc(doc(firestore, 'users', id))));
        
        for (const uSnap of userSnaps) {
          if (uSnap.exists()) {
            const uData = uSnap.data();
            // Los clientes NO reciben avisos internos por WhatsApp (evita mensajes dobles y texto interno)
            if (uData.role === 'cliente') continue;
            const targetPhone = uData.phone || uData.whatsappPhone || uData.phoneNumber;
            if (targetPhone) {
              dispatchUniversalWhatsApp({
                phone: targetPhone,
                imageUrl,
                message: internalNoticeMessage(title, message, link),
                module: 'orders'
              }).catch(e => console.warn("[Notifications] Error en despacho WhatsApp:", e));
            }
          }
        }
      } catch (waErr) {
        console.warn("[Notifications] Error en motor omnicanal de WhatsApp:", waErr);
      }
    }
  } catch (e) {
    console.error("[Notifications] Fallo crítico al guardar notificaciones en base de datos:", e);
  }
}
