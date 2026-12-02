(function (root) {
  'use strict';

  const { paintTile, paintFurniture } = root.DormArt;

  function drawStudy(context, player, light, brightness, isDesk, fullLight = false) {
    const sector = new Path2D();
    sector.moveTo(player.x, player.y);
    sector.arc(player.x, player.y, light.range, player.angle - light.halfAngle, player.angle + light.halfAngle);
    sector.closePath();
    const left = Math.floor(player.x - light.range);
    const top = Math.floor(player.y - light.range);
    const right = Math.ceil(player.x + light.range);
    const bottom = Math.ceil(player.y + light.range);
    context.save();
    context.clip(sector);
    context.globalAlpha = brightness;
    const desk = { kind: 'desk', width: 1, height: 1, solid: true, fabric: '#655846' };
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        paintTile(context, x, y, 'concrete');
        if (!isDesk(x, y)) continue;
        desk.x = x;
        desk.y = y;
        paintFurniture(context, desk);
      }
    }
    if (!fullLight) {
      context.globalAlpha = 1;
      const glow = context.createRadialGradient(player.x, player.y, 0.3, player.x, player.y, light.range);
      glow.addColorStop(0, '#080d0d00');
      glow.addColorStop(0.56, '#080d0d16');
      glow.addColorStop(1, '#080d0dbb');
      context.fillStyle = glow;
      context.fill(sector);
    }
    context.restore();
  }

  root.DormHorror = { drawStudy };
})(globalThis);
