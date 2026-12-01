-- name: Bounce
-- about: Your words bounce around and change color when they hit a wall.
-- params: {text = "HI!", font = "big"}
local x, y, vx, vy, w, h, hue
function setup()
  local f = P.font or "big"
  w = textwidth(P.text or "HI!", f)
  h = (f == "big") and 14 or (f == "normal" and 7 or 5)
  x, y, vx, vy, hue = 5, 5, 14, 9, 0
end
function draw(t)
  x, y = x + vx / 30, y + vy / 30
  if x < 0 then x = 0; vx = -vx; hue = hue + 70 end
  if x + w > W then x = W - w; vx = -vx; hue = hue + 70 end
  if y < 0 then y = 0; vy = -vy; hue = hue + 70 end
  if y + h > H then y = H - h; vy = -vy; hue = hue + 70 end
  clear()
  text(P.text or "HI!", x, y, hsv(hue, 0.8, 1), P.font or "big")
end
