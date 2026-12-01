-- name: Starting up
-- about: The sign's own screen while it connects (STATUS is set by the sign).
-- params: {}
function draw(t)
  clear()
  local word = "GLOW"
  local w = textwidth(word, "big")
  local x = math.floor((W - w) / 2)
  for i = 1, #word do
    local c = hsv((t * 120 + i * 50) % 360, 0.7, 0.6 + 0.4 * math.abs(math.sin(t * 2 + i)))
    x = x + text(word:sub(i, i), x, 3 + math.floor(math.sin(t * 4 + i) * 1.5 + 0.5), c, "big") + 2
  end
  local s = STATUS or "HELLO"
  text(s, math.floor((W - textwidth(s, "tiny")) / 2), 25, 0x888888, "tiny")
end
