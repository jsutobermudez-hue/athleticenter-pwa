import assert from 'node:assert/strict';
import { resolveNotificationRoles } from '../notifications';

// 1. broadcast=true nunca incluye 'cliente' por defecto
const broadcastDefault = resolveNotificationRoles({ broadcast: true });
assert.equal(broadcastDefault.includes('cliente'), false, 'broadcast por defecto no debe incluir cliente');
assert.deepEqual(
  broadcastDefault.sort(),
  ['admin', 'deposito', 'gerencia', 'superadmin', 'ventas'].sort()
);

// 2. roles explícitos con 'cliente' filtran 'cliente' por defecto
const rolesStripped = resolveNotificationRoles({
  roles: ['admin', 'ventas', 'cliente'],
});
assert.equal(rolesStripped.includes('cliente'), false, 'roles sin allowClientBroadcast deben excluir cliente');
assert.deepEqual(rolesStripped, ['admin', 'ventas']);

// 3. allowClientBroadcast=true lo habilita solo cuando es intencional
const broadcastExplicit = resolveNotificationRoles({
  broadcast: true,
  allowClientBroadcast: true,
});
assert.equal(broadcastExplicit.includes('cliente'), true);

const rolesExplicit = resolveNotificationRoles({
  roles: ['admin', 'cliente'],
  allowClientBroadcast: true,
});
assert.deepEqual(rolesExplicit, ['admin', 'cliente']);

// 4. Sin roles ni broadcast retorna lista vacía
assert.deepEqual(resolveNotificationRoles({}), []);

console.log('✅ OK: Aislamiento de notificaciones por rol verificado correctamente.');
