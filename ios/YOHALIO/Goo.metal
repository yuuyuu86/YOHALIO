#include <metal_stdlib>
#include <SwiftUI/SwiftUI_Metal.h>
using namespace metal;

/// Metaball threshold: the layer under it is blurred white shapes; where the blur is dense enough it becomes solid
/// paper, so shapes that come close reach for each other and merge like liquid.
[[ stitchable ]] half4 gooThreshold(float2 position, SwiftUI::Layer layer, half4 color) {
    half a = smoothstep(half(0.44), half(0.56), layer.sample(position).a);
    return half4(color.rgb * a, a);
}
