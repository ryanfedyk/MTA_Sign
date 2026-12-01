-- name: Message
-- about: Scrolls your words across the sign.
-- params: {text = "Hello!", color = 0xff66cc, rainbow = true, speed = 30}
local msg, x, w
function setup()
  msg = P.text or "Hello!"
  w = textwidth(msg, "big")
  x = W
end
function draw(t)
  clear()
  local speed = P.speed or 30
  x = W - (t * speed) % (w + W)
  if P.rainbow then
    local cx = math.floor(x)
    for i = 1, #msg do
      local ch = msg:sub(i, i)
      local y = 9 + math.floor(math.sin(t * 5 + i * 0.6) * 2 + 0.5)
      cx = cx + text(ch, cx, y, hsv((i * 25 + t * 90) % 360, 0.7, 1), "big") + 2
    end
  else
    text(msg, math.floor(x), 9, P.color or 0xff66cc, "big")
  end
end
