// Dev only (&grips=1): draw the measured holds as bright sticks, using the shipped swords for the hilt dimensions.
// Give the sticks their own sockets so they stay on the bones even when the kit is hidden (&grips=2) or sheathed.
import * as THREE from 'three';
import { grip, shieldSocket } from './chars/weapons.js';

function pommelHeight({ anchors, object }) {
  if (anchors.pommel) return anchors.pommel.position.y;
  // The longsword has no pommel anchor. Its meshes are in sword space, with the grip along +y.
  let bottom = Infinity;
  object.traverse((n) => {
    if (!n.isMesh) return;
    const g = n.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    bottom = Math.min(bottom, g.boundingBox.min.y);
  });
  if (!Number.isFinite(bottom) || bottom >= 0) throw new Error('grips: no sword geometry below the palm');
  return bottom;
}

export async function showGrips(ctx, hideKit) {
  const mat = (c) => new THREE.MeshBasicMaterial({ color: c, depthTest: true });
  const sword = ({ char, kit }, len, color) => {
    const { anchors, kind } = kit.sword;
    const guardY = anchors.guard.position.y, pommelY = pommelHeight(kit.sword);
    const s = grip(char);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, len, 0.008), mat(color)); blade.position.y = guardY + len / 2; s.add(blade);
    const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, guardY - pommelY, 8), mat(0xffffff)); hilt.position.y = (guardY + pommelY) / 2; s.add(hilt);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 0.02), mat(0xffffff)); guard.position.y = guardY; s.add(guard);
    if (kind === 'greatsword') { const k = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), mat(0x00ffff)); k.position.y = -0.137; s.add(k); }
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 8), mat(0xffff00)); s.add(palm);
  };
  sword(ctx.player, 0.9, 0xff40ff);
  sword(ctx.boss, 1.2, 0x40ff40);
  const sh = shieldSocket(ctx.player.char);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.02, 32), new THREE.MeshBasicMaterial({ color: 0xff8030, transparent: true, opacity: 0.6 })); disc.rotation.x = Math.PI / 2; disc.position.z = 0.03; sh.add(disc);
  const up = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.31, 0.03), mat(0xffffff)); up.position.set(0, 0.155, 0.05); sh.add(up);
  if (hideKit) {
    // Fades and sword pickups reset visibility. Keep the debug overlay alone after restarts, too.
    const hide = () => {
      ctx.player.kit.sword.object.visible = false;
      ctx.player.kit.shield.object.visible = false;
      ctx.boss.kit.sword.object.visible = false;
    };
    hide();
    ctx.gfx.onBeforeRender(hide);
  }
}
