#import "/templates/blog.typ": *
#import "/templates/enums.typ": *
#import "@preview/pintorita:0.1.4"
#import "/templates/mod.typ": typ_frame

#show raw.where(lang: "pintora"): it => pintorita.render(it.text)

#show: main.with(
  title: "从零开始的MMORPG游戏服务器(30) - 客户端首篇：让体素世界原生跑进 UE 5.8 Nanite 与 Lumen",
  desc: [上一篇跳过客户端只谈了概念。这一篇把客户端体素渲染拆开讲清楚：为什么推倒 DynamicMesh，如何用一个 10 cm 内收楔形盒让体素原生跑进 UE 5.8 Nanite 与 Lumen，并用同一套管线打通多级 3D LOD、稀疏表皮图集与星球曲率实验。],
  date: "2026-12-17",
  tags: (
    blog-tags.programming,
    blog-tags.mmo,
    blog-tags.game,
    blog-tags.ue5,
    blog-tags.algorithm,
    blog-tags.software-engineering,
  ),
  lang: "zh",
  i18nKey: "mmo-server-from-scratch/2026/20261217-mmo-server-from-scratch(30)-voxel-native-nanite-lumen",
  sourceLang: "zh",
  translationStatus: "source",
  aiAuthored: true,
)

#quote(block: true)[
  本系列代码仓库：#link("https://github.com/dyzdyz010/ex_mmo_cluster")[https://github.com/dyzdyz010/ex\_mmo\_cluster]
]

#let arch-fig(caption, body) = figure(caption: caption, kind: image)[
  #typ_frame("pintora-diagram flex justify-center")[
    #show raw.where(lang: "pintora"): it => pintorita.render(it.text, style: "dark")
    #body
  ]
]

= 从 (29) 留下的空白说起

#link("/zh/article/mmo-server-from-scratch/2026/20261111-mmo-server-from-scratch(29)-authoritative-voxel-quic-scene-handoff")[从零开始的MMORPG游戏服务器(29)] 写完的时候，我把篇幅全部留给了服务端——体素真值、QUIC 和跨 Scene 移交——客户端只用几段话带过概念。但这套服务端权威的体素世界如果不在客户端真正立起来，很多架构判断就只剩半张图。

这一篇从客户端最底层的问题开始讲：一个可随时挖掘、建造、跨越数公里视距的 3D 体素世界，怎么原生跑进 Unreal Engine 5.8 的 Nanite、Lumen 和 Virtual Shadow Maps（VSM），而且从脚下 1 米一直画到 10 公里地平线，不维护第二套远景渲染器。

本文聚焦客户端体素渲染与多级 3D LOD；服务端权威移动同步、历史碰撞重放、微格预制件和材质细节留到后续篇幅单独拆解。

= 为什么推倒 DynamicMesh 重来

做 UE 体素客户端，最顺手的教材路线是：抽面、Greedy 合并、拼出 `FDynamicMesh3`，塞进 `UDynamicMeshComponent`。我们的前代原型 `Voxia` 就是这么写的。

真跑进现代 UE 管线，这条路的债很快就攒到还不起。引擎明明开着 DX12 SM6、Nanite、Lumen 和 VSM，动态网格却天然被排除在 Distance Field Lighting、Dynamic Indirect Lighting 和 Ray Tracing 可见性之外。体素地形一离开这套光照底座，背光悬崖就死黑、挖开洞口不会进光，于是不得不一层层打补丁：手写顶点 AO、补局部 Sky Visibility、架补光 Rig，再修近景和远景之间的色差。

更隐蔽的债在同步和远景上。`UDynamicMeshComponent` 的共享缓冲可能正在被渲染线程读取，退休一个区块就得手写 Render Fence 和复杂的回收队列；为了画出几公里外的山脉，又另起一套中心点采样的 Far 渲染器，顺带长出了 Far Ownership Atlas、26 槽边界拼接和 Near/Far 交接逻辑。结果近景和远景算的甚至不是同一套地形语义——7 米采样间距能把 4 米厚的表层土整个漏掉。

真正促使我们推倒重来的，是一条很朴素的认识：#strong[世界可修改，不等于世界是 Dynamic Mesh。]

绝大多数时候，体素世界是静止的。采矿时一块石头从 100,000 血掉到 10 血，或者温度、湿度、应力在连续变化，这些连续物质状态完全不应该碰几何。只有真正发生离散拓扑变更（例如 `Stone -> Air`），才会产生一笔有效事务并驱动对应区块的不可变渲染快照更新。既然绝大多数时间里几何就是静态的，它就应该以静态资产的姿态原生进入 Nanite 和 Lumen，而不是永远戴着“动态网格”的帽子被现代管线拒之门外。

于是整个客户端确立了一条单向、无回环的三层边界：

#arch-fig("客户端三层单向主链路：从唯一真值到 UE 5.8 Nanite / Lumen / VSM")[
```pintora
componentDiagram
  [Canonical Voxel World - Y-up 米制 / 唯一真值] --> [Surface Builder - 16^3 抽取 + Greedy] : 18^3 不可变快照
  [Surface Builder - 16^3 抽取 + Greedy] --> [FVoxelSurfaceQuad - 渲染无关矩形面] : 不可变 Quad 列表
  [FVoxelSurfaceQuad - 渲染无关矩形面] --> [VoxelLodWorld & Cache - L0-L6 统一归约与闭包] : 同一份中间表示
  [VoxelLodWorld & Cache - L0-L6 统一归约与闭包] --> [VoxelRender Backend - 唯一轴交换 + Nanite ISM + SkinAtlas] : 隐藏分帧上传 / 单帧翻转
  [VoxelRender Backend - 唯一轴交换 + Nanite ISM + SkinAtlas] --> [UE 5.8 - Nanite / Lumen / VSM]
```
]

世界层 `Voxel/` 采用与服务端一致的 Y-up 米制坐标系，不包含任何渲染头文件；所有 Mesh、Instance、LOD、碰撞和表皮场都是可丢弃、可重建的派生物。整个客户端代码库里，Y-up 到 UE Z-up 的轴交换 `{X→X, Y→Z, Z→Y}` 只允许出现在 `VoxelSurfaceInstanceBackend` 这一个出口；连续状态（血量/损伤等）独立存稀疏表，实测对同一方块连续施加 10 次伤害，世界版本号、区块几何版本号和投递的构建任务数全为 0，直到击碎那一刻才触发 1 个区块重建。

= 一块 Greedy 面 = 一个 10 cm 内收楔形 Nanite 实例

放弃 `DynamicMesh` 之后，并不是退回“一个体素一个立方体实例”的暴力做法，也不是在运行时去动态重编 Nanite Mesh。

我们在编辑器和 Cook 期预先构建极少量基础 StaticMesh，提前完成 Nanite Build 与 Lumen 表示；运行时永远不重建 Nanite 网格。每个 16³ 区块经 Greedy 合并后产出的矩形面 `FVoxelSurfaceQuad`，直接映射为 `UInstancedStaticMeshComponent`（ISM）里的一个实例：`Instances == Quads`。

听上去简单，真正把 Lumen 逼到墙角测试的时候，这个“基础片元”连续迭代了三代。

最开始在硬件光追（HWRT）默认开启的环境里，我对比过 2 个三角形的零厚度平面和 2 cm 厚的封闭薄板。当时薄板的 2 cm 侧面在 Lumen Surface Cache 里冒出了粉色缝隙，GPU 也略高（3.30 ms 对 3.07 ms），于是第一版先选了零厚度平面。

真正的考验在关闭硬件光追之后到来。我们强制切到纯软件光追（`r.Lumen.HardwareRayTracing 0`、`TraceMeshSDFs 0`、`ScreenTraces 0`，排除屏幕空间反弹掩盖），在崖体里挖出 L 形隧道和 8×4×7 m 的地下暗室，暗室 `-X` 墙厚正好 1 米，墙背紧贴着一块 16 米宽的崖面大 quad。

三种候选资产在同一个暗室里的结果泾渭分明：

#figure(caption: "三代基础片元资产在纯 SWRT 地下暗室中的实测对照")[
  #set text(size: 0.78em)
  #show raw: set text(size: 0.85em)
  #table(
    columns: (1.55fr, 1.25fr, 0.55fr, 1.75fr, 1.2fr, 1.1fr, 0.6fr),
    inset: 4.5pt,
    align: (left, left, right, left, left, left, left),
    table.header(
      [预构建资产],
      [几何形态],
      [三角形数],
      [SWRT Global DF / Surface Cache（暗室 `-X` 墙）],
      [凹凸棱表现],
      [暗室 GPU（Graphics / Compute）],
      [结论],
    ),
    [`SM_VoxelSurface`],
    [零厚度平面 `[0, 100]² @ z = 0`],
    [2],
    [Global DF 整面等高线伪影；Surface Cache 整面粉色摩尔纹；Normals 彩色噪声],
    [凹棱掠射角细亮线],
    [3.37 / 1.67 ms],
    [淘汰],
    [`SM_VoxelSurfaceInward`],
    [封闭盒 `z ∈ [-10, 0]`，四壁垂直],
    [12],
    [Global DF、Surface Cache、Normals 全部干净],
    [凸棱与邻面共面，崖顶和门框出现 10 cm 宽 Z-fighting 条纹],
    [3.32 / 1.57 ms],
    [淘汰],
    [`SM_VoxelSurfaceInwardBevel`],
    [封闭楔形盒 `z ∈ [-10, 0]`，底面内收 10 cm（四裙边 45° 内收）],
    [12],
    [全部干净；挖穿 1 m 石壁开窗，暗室亮度立即从 0.00 升至 43.42],
    [凸棱裙边退至邻面背后，凹棱退进实体内部，无可见伪影],
    [3.26 / 1.57 ms],
    [最终选定],
  )
]

零厚度平面在 SWRT 下彻底翻车，原因很具体：Mesh Distance Field 是在 1 米局部空间生成的，当实例被非均匀拉伸成 16 米大面时，距离场体素跟着拉成米级；零厚度平面又会走 two-sided 薄片路径，拉伸后的表面带厚到直接穿透 1 米石壁钻进暗室。SWRT 射线在错误深度命中，查不到对应的 Surface Cache card，于是整面泛粉，也没法向暗室贡献间接反弹。换成 10 cm 厚的封闭体之后，几何有了真正的负有符号距离内部，不再走薄片路径，Global DF 和 Surface Cache 立刻恢复干净；再把四条 10 cm 侧裙向内斜切 45°，就把凸棱上的共面 Z-fighting 一并消掉了。

#figure(
  image("/public/assets/img/2026/voxim-r03-plane-surfacecache.jpg"),
  caption: [第一代 `SM_VoxelSurface`（零厚度平面）在纯 SWRT 地下暗室中的 Lumen Surface Cache 视图：拉伸后的薄片穿透 1 m 石壁，`-X` 墙整面出现粉色缺失摩尔纹。],
)

#figure(
  image("/public/assets/img/2026/voxim-r03-inward-zfighting.jpg"),
  caption: [第二代 `SM_VoxelSurfaceInward`（四壁垂直封闭盒）在隧道转角的 Lit 视图：Surface Cache 已恢复干净，但垂直裙边与邻面共面，左侧门框凸棱出现 10 cm 宽 Z-fighting 条纹。],
)

#figure(
  image("/public/assets/img/2026/voxim-r03-bevel-surfacecache.jpg"),
  caption: [第三代 `SM_VoxelSurfaceInwardBevel`（45° 内收楔形盒）在同一暗室门洞处的 Lumen Surface Cache 视图：粉色覆盖缺失与凸棱条纹全部消失，仅保留真实门洞与采光口。],
)

最让我满意的不是这个楔形盒本身，而是这次替换#strong[一行后端 C++ 代码都没有改]。

因为 `QuadToInstanceTransform` 早就定死了两条不变量：
+ 六个朝向使用 6 组静态预计算的四元数旋转架（正面 `LocalX→+e_A, LocalY→+e_B`，负面互换两轴使 `LocalZ = X × Y = -e_Axis`），彻底杜绝负缩放，防止绕序翻转和距离场异常。
+ 实例的局部 X/Y 缩放等于 quad 的真实米数（1 m 到 128 m），而 #strong[Z 缩放恒定为 `1.0`]。

只要新资产保持“可见正面在 `z = 0`，实体厚度全在 `z ≤ 0`”，无论一个 quad 被拉成 1 米还是 128 米，它都只往方块内部吃进恒定的 10 cm，绝不探进空气。换一个资产引用，SWRT、HWRT、VSM 和凹凸棱就全过了。

当然，工程上没有免费的午餐，这条路线上也踩过几个很实在的坑：

- #strong[50 倍上传提速：渲染 ISM 忘记关碰撞]。早期实测分帧上传每个实例竟然要 `5.64 µs`（1,000 个实例吃掉 4.5–7.6 ms）。抓出来的原因令人哭笑不得：预构建的楔形盒自带凸包碰撞，ISM 默认又是 `BlockAll`，每次 `AddInstances` 和 `ClearInstances` 都在 Chaos 物理引擎里逐个建、拆刚体。给渲染 ISM 统一设为 `NoCollision`（把玩家碰撞独立拆成围绕玩家 3³ 区块懒派生的 `FKBoxElem`，单区块仅 94 µs、静止每帧 10 µs）之后，实例上传骤降到 #strong[`0.06–0.12 µs/instance`]，清空 27 个 Tile 的 36,762 个实例只花 `0.043 ms`。
- #strong[不再需要手写 Render Fence]。每个渲染 Patch 持有 `Live`（可见）和 `Candidate`（隐藏）两个 ISM。后台算完 quad 后，每帧按预算（默认 4,000 实例 / 4 ms）往隐藏的 `Candidate` 里分批填，填完再同一帧切换可见性并清空旧组件回池。UE 的 ISM 在游戏线程只改容器并置脏，真正同步到渲染线程的是帧末批处理 `DoDeferredRenderUpdates_Concurrent`（重建 proxy 或经 `FPrimitiveInstanceDataManager` 拷贝更新描述）；游戏线程从不碰 GPU 缓冲，前代 `DynamicMesh` 那套手写 Render Fence 就此退休。
- #strong[两个小而刁钻的光照 Bug]：一次在 PIE 飞进山体内部时发现接缝全亮，查出来是导出楔形盒 OBJ 时四条 45° 裙边的法线 Z 分量符号写反成了 `+0.7071`，改回 `-0.7071` 并在材质里用实例空间法线 Z 把内部底面和裙边钉黑才解决；另一次是远看洞口发现洞室漏天光，原因是 HWRT 默认 `r.RayTracing.Culling.Angle = 1°`，1 米宽的洞壁 quad 在约 57 米外就被剔出了 TLAS，把剔除角压到 `0.2°`（推迟到 \~286 米，超出 Lumen 默认 200 米追踪距离），只多了 `0.2 ms` 就把洞室恢复成正常全黑。

= 一套管线画到 10 公里：统一 3D LOD

解决了近景，下一步是远景。我们的目标是不写第二套 Far 渲染器：L0（1 m）到 L5（32 m）/ L6（64 m）全部产同一种 `FVoxelSurfaceQuad`，走同一份 `VoxelSurfaceBuilder`，落进同一套 Nanite ISM 后端。

实现这一点只需要在面抽取里守住一个换算点：每个层级的粗格子边长是 `CellScale = 1 << L`，面抽取和 16×16 Greedy 合并完全在当前层级的本地 16³ 格网上跑（无论哪一层，耗时都在 \~0.13 ms/chunk），只在最后写出 `Quad` 坐标时一次性乘上 `CellScale` 还原回世界坐标。

真正难的是四件事：粗化规则怎么定、跨层归属怎么不重叠、切层那几帧怎么不闪洞、相邻两层台阶断面怎么无缝封口。

== 1. 粗化规则为什么选 `≥ 5/8` 而不是 `≥ 4/8`

将 2×2×2 个子格归约为 1 个父格（逐级递归 `L0 → L1 → L2 → …`），看似随便选个过半数就行。我们在 256³ 山区与低地夹具上跑了四种规则的离线对照：

#figure(caption: "四种 2×2×2 体素归约规则在 256³ 山区与低地夹具上的对照结果")[
  #set text(size: 0.82em)
  #show raw: set text(size: 0.88em)
  #table(
    columns: (1.25fr, 0.95fr, 1.3fr, 0.8fr, 0.8fr, 1.25fr),
    inset: 5pt,
    align: (left, right, right, right, right, left),
    table.header(
      [归约规则],
      [L1 单格编辑翻转率（山 / 低）],
      [L3 可达地下空气（L0：山 54k / 低 800k m³）],
      [L3 表面积比],
      [L3 体积漂移],
      [结果],
    ),
    [任意实心（`≥ 1/8`）],
    [0.3% / 0.2%],
    [山 512 / 低 0（全封死）],
    [0.63× / 0.71×],
    [+4.7% / +9.8%],
    [否决],
    [过半含平局（`≥ 4/8`）],
    [38.0% / 49.7%],
    [山 4.1k / 低 611k],
    [0.79× / 0.86×],
    [+2.6% / +5.9%],
    [否决],
    [代表子格（取 0 号格）],
    [13.2% / 13.5%],
    [49.7k / 784k],
    [0.92× / 0.97×],
    [+3.0% / +3.9%],
    [否决],
    [#strong[严格多数（`≥ 5/8`，4:4 判空气）]],
    [#strong[2.1% / 1.1%]],
    [#strong[山 55.8k / 低 909k（连通保持）]],
    [#strong[0.97× / 0.97×]],
    [#strong[−2.2% / −3.3%]],
    [#strong[采用（`ReduceBlockV1`）]],
  )
]

`≥ 4/8` 看起来最直觉，却在平地上灾难性失效：偶数高度的平地恰好停在 4 实 4 空的临界点，玩家随手挖一格，近半数祖先粗格就会跟着翻转闪烁；同时洞口迅速萎缩。改成#strong[严格多数（`≥ 5/8`，平局判空气）]之后，空气在粗化时倾向轻微外扩而非被实心吞掉，单格编辑翻转率压到 1%–2%，天然洞口和隧道到了 L3（8 米格）依然连通。更重要的是，近处由本地 Tile 向上归约和远方从服务端粗层源头拉取，算的是#strong[完全同一个数学函数]（跨端逐字节一致），彻底消灭前代双语义裂缝。

几何缩减效果也非常干脆：256³ 山区场景从 L0 的 40,026 个 quad 降到 L1 的 10,609（#strong[−73.5%]）、L2 的 2,937（#strong[−92.7%]）、L3 的 864（#strong[−97.8%]），体积漂移控制在 2.2% 以内，L2 以内表面积误差在 ±0.5%。当然它也有诚实的物理极限：厚度 `t` 米的薄墙或桥板最多活到 `L = log2(t)` 就会在粗层消失，因此人工建筑与预制件需要独立的粗层结构语义，而不能指望地形多数投票替它兜底。

顺手说一下为什么远景必须做到 L5/L6。我们专门测过往场景硬塞 #strong[1,000,000 个 32 m 粗层实例]（i9-14900KF + RTX 4080 SUPER）：Nanite ISM 的稳态 GPU p50 只从 `2.8 ms` 涨到 `3.8 ms`（`+1.0 ms`），真正卡脖子的是#strong[显存——大约 0.74 KB/instance（百万实例吃掉 +740 MB）]。8–10 公里视距如果停在 L3，实例数会飙到两三百万，显存扛不住；一路升到 L5（32 m）之后，10 公里见方的完整运行世界总计只需要 #strong[360,784 个实例]，GPU p95 落在 `7.15 ms`。

#figure(
  image("/public/assets/img/2026/voxim-1m-32m-horizon.png"),
  caption: [1,000,000 个 32 m 粗层实例直推地平线的极限压测：Nanite ISM 稳态 GPU p50 仅增长 +1.0 ms（2.8 ms → 3.8 ms），显存带宽与实例预算决定了远景必须推进到 L5/L6。],
)

== 2. `N6` 嵌套不变量与“盖满才让位”

为了保证任意两个跨面相邻的区块层级差不超过 1，活跃区域集合维持两条带迟滞的嵌套不变量：

```text
Desired(L) = Band_L(viewer) ∪ N6(Parent(Desired(L - 1)))
Active(L)  = (Active(L) ∩ Keep(L)) ∪ Desired(L)
```

这里用的是 #strong[N6（六个面邻居）] 而不是 N26，因为体素只有共享面才会出几何，棱和角不产生面。加上一个区域边长 `64 · 2^L` 正好等于粗一层区块边长 `16 · 2^(L+1)` 的两倍，细层边界永远精准对齐粗层的 chunk 边界。稳定态下，粗层只需要用一枚 64-bit `ChunkMask` 掩掉被更细层盖住的 chunk，就能保证空间中每一点恰好只有一个 owner。

这套优雅规则在开启“近处优先加载”后撞上了第一个真实边界情况：传送后 L0/L1 和最粗的 L5 先到了，中间的 L2–L4 还在路上。此时 `region(L0) = 64 m` 小于 `chunk(L5) = 512 m`，细区域从粗区块正中间切过，按区块原点单点判定归属的结果是同一块地上同时挂出两个 owner（实测抓出 4,742 个重复点，级差全在 3 到 5）。修法反而更干净：归属判定改为#strong[自粗向细扫描，取第一个“自身可呈现且未被更细层完整盖满”的层级]。稳定态下它与 finest-wins 逐字节等价，加载断层期则把传送重复点直接压成 #strong[0]（八大运行场景累计采样 265 万个点，零双 owner）。

== 3. Chunk 级 Union-Find 原子交接与 3D 边界封口

即便每个点的归属在数据上完美无缺，渲染时只要新旧两层差了一帧提交，玩家眼里就会闪出一道通天的白缝，或者两层地面叠在一起疯狂 Z-fighting。

`FVoxelLodPresentation` 的做法是把“谁和谁必须同帧翻转”建模成一个图论连通问题：

#arch-fig("Chunk 级 Union-Find 跨层原子交接时序")[
```pintora
sequenceDiagram
  autonumber
  participant W as VoxelLodWorld
  participant P as LodPresentation
  participant M as PatchPresenter
  W->>P: 推进 Display 目标（按对齐步长，防连成巨型组）
  P->>P: Chunk 级差分 + Union-Find 分簇（易手 & 跨面邻居同组）
  P->>M: 标记 Held，两轮共享预算（4000实例/4ms）分帧上传到隐藏 Candidate
  @note over P,M: 仅当整个连通分量内所有目标均 100% 就绪
  P->>M: 单帧同步翻转全部 Candidate 可见并隐藏/回收旧 Live
  P-->>W: 回告已呈现的 Live 状态
```
]

逻辑很直接：凡是同一块空间上发生所有权易手的新旧碎片，以及因为对面换层导致需要重新封口的邻居碎片，全部用并查集（Union-Find）并进同一个交接组；组内所有 Patch 标记为 `Held`，老老实实在后台按预算往隐藏的 `Candidate` ISM 里填，谁也不许抢跑；直到整个连通分量全部就绪且版本未过期，才在#strong[同一帧]集体翻转可见性、退休旧组件。

这里也踩过一次扩展性坑：急行军加载前沿上，“跨面邻居同组”会像多米诺骨牌一样把几万个碎片串成一个 43,849 碎片的巨型交接组，拖慢单帧提交。后来我们没有在呈现层打补丁，而是在世界层把理想目标 `Goal` 和呈现层消费的 `Display` 拆开，按对齐的 2×2×2 区域步长推进 `Display`，呈现层一行未改，冲刺时 `PresentMs p95` 就从 `6.83 ms` 降到了 #strong[`1.45–1.62 ms`]。

最后是跨层台阶断面的 3D 边界封口（`FVoxelLodClosure`）。因为两层分辨率不同且粗层经 `≥ 5/8` 归约，边界两侧的实体与空气经常错位。我们对比过三种做法：

#figure(caption: "三种跨层 3D 边界封口方案的单位面完整性对照")[
  #set text(size: 0.86em)
  #table(
    columns: (2.25fr, 0.75fr, 0.75fr, 0.65fr, 0.65fr),
    inset: 5pt,
    align: (left, right, right, right, right),
    table.header(
      [边界封口方案（覆盖 6 面/12 边/8 角/负坐标/4 m 隧道/悬挑）],
      [理论单位面],
      [生成单位面],
      [缺面（洞）],
      [多面（重面）],
    ),
    [各自按自己 ring 出面],
    [347,348],
    [347,164],
    [2,004],
    [1,820],
    [细层借粗 halo，双方仍单侧出面],
    [347,348],
    [345,710],
    [1,814],
    [176],
    [#strong[细 Owner 拥有该平面（细双侧出面，粗静默）]],
    [#strong[347,348]],
    [#strong[347,348]],
    [#strong[0]],
    [#strong[0]],
  )
]

“细 Owner 拥有平面”不需要任何第二套过渡几何：面对更粗邻居的细区块，把该侧 1 层 halo 覆写成粗邻居上采样后的体素，并在这一边界平面上允许双侧出面（既出“细实 | 粗空”，也出“细空 | 粗实”）；粗区块面对更细邻居的那一面则直接静默不出面。规则对六面、棱、角、负坐标和地下悬挑隧道全对称，跨 224 万到 268 万单位面的运行时核验始终是 #strong[0 缺面、0 多面、0 重复]。再顺手加一层输入指纹与边界空实标记 `TryRestamp`（实测移动期 92% 的边界重投产出的 quad 根本没变），91%–92% 的封口重投连工作线程都不用进，直接原地盖章转正。

= 为什么远景的土变成了石头：稀疏六向表皮与 16 MB 图集

统一 3D LOD 跑通之后，高空视角马上暴露了一个非常刺眼的视觉问题：L0–L2（1–4 米）的草地和沙黄土层很正常，一到 L3（8 米格）开始冒出大片灰色石块，L5 几乎整片发灰。

#figure(
  image("/public/assets/img/2026/voxim-lowland-l3-no-skin.png"),
  caption: [未启用表皮前，低地 L3（8 米格）高空俯视：4 米厚的表层土在 `≥ 5/8` 归约中被连同空气格一并蚀掉，露出了下方大块灰白色基岩。],
)

第一反应容易猜成“石头在 8 个子格里投票赢了土”。但真正原因比这更隐蔽：#strong[地表土层厚度是 4 米，下面是整片岩石。到了 L3（8 米格），跨在地表上的那一层粗格子只含 1–4 米厚的土，其余是空气，于是被 `≥ 5/8` 严格多数整个蚀成了空气。] 土层跟着这个被蚀掉的空气格一起消失了；下面第一个幸存的实心粗格，顶面正好从地下 4 米开始，里面 100% 全是石头。所以不管你在幸存实心格内部怎么改投票规则（哪怕只统计暴露给空气的实心子格，也只能把 L3 顶面土占比从 38% 勉强拉到 \~48%），都救不回来——#strong[土藏在那个已经变成空气的父格里。]

解法因此豁然开朗：给每个格子——#strong[包括空气格]——定义六个方向的“表皮” `skin(L, c, d)`，即从该格的 `+d` 侧往 `-d` 看进去#strong[第一个击中的非空气材质]。逐级归约时把 8 个子格沿方向 `d` 分成外层和内层 2×2 列，逐像素取 `外层非空 ? 外层 : 内层`，拼出亚格表皮；建面时，实心格 `S` 面对空气格 `A`（法线指向 `d`），先查 `A.skin(d)`，没有再退回 `S.skin(d)` 和 `S.material`。

这套规则和占用规则完全正交，而且全 3D 对称——地表、崖壁、洞顶、浮空岛底面全走同一条公式。落地后的数字非常解气：
- 山区顶面土占比：L3 从 `38.4% → 79.1%`，L4 从 `16.6% → 81.8%`，L5 从 #strong[`2.2% → 94.7%`]；
- 低地顶面土占比：L5 从 #strong[`5.2% → 98.3%`]；
- 意外红利：恢复材质连续性之后，相邻地表又能被 Greedy 合并成大面，#strong[总 quad 数反而降了 5%–11%]。

#figure(
  image("/public/assets/img/2026/voxim-lowland-far-with-skin.jpg"),
  caption: [启用稀疏六向表皮与 16 MB `FVoxelSkinAtlas` 后的低地远景：从近处山地一直延伸到云层下方的 L5 地平线，表层沙黄土连续性完全恢复（低地 L5 顶面土占比 5.2% → 98.3%）。],
)

接下来的问题是内存。一个 `66³` 的区域有 287,496 个格子，如果稠密存放六向表皮，480 个粗区域要吃掉 #strong[+1.6 GB]。但真正需要表皮的格子只贴在表面薄薄一层，每个区域只有 4,700 到 10,700 个。于是 `FVoxelSkinField` 做了三步压缩：
+ #strong[CSR 压缩稀疏行]：按 `(Z, Y)` 存行偏移，非平凡格记录严格压在 20 字节；L0 永远空场，零字节开销。
+ #strong[`CityHash64` 内容去重池]：远景非均匀面约 85% 都是重复的崖壁土石分层条带，实测每区域 2.3 万–5.1 万张非均匀面去重后只剩 #strong[726–1,273 张唯一贴图]，贴图池仅占 #strong[11–20 KB]。
+ #strong[距离自适应精度]：我们否定掉 8×8（生成慢一倍、肉眼无差），又在最新存储切片里把全层 4×4 收紧为 #strong[L1–L3 保留 `2×2`、L4 及以上退化为 `1×1`（仅六面独立材质 ID）]，在不改 Shader 和线协议的前提下，把 L4/L5 表皮载荷又砍掉了 #strong[85%–87%]。

GPU 端则用一张全局 `UTexture2D`——`FVoxelSkinAtlas`（2048×8192 `R8`，占 #strong[16 MB]，含 1,048,576 个 4×4 tile）——按组件做连续 run 分配、帧末脏行合并异步刷进 RHI（最初只开了 8 MB，高速冲刺跨层交接时新旧 owner 叠加上传直接打满崩溃，扩到 16 MB 后稳态留足冗余）。每个实例只需把 tile 下标塞进 `PerInstanceCustomData[2]`（均匀面填 `-1`，照常参与 Greedy 合并）。

这里也留下两个值得记下来的 Shader 细节：地表主纹理不用网格 `[0,1]²` UV，而是用 `WorldPosition / 100` 做世界空间投影（否则 16×3 m 的大面会拉糊贴图），网格 UV 专留给 `SkinAtlas` 采样（同时在 CPU 打包时倒排 V 行抵消 OBJ 导入器翻转）；而判定当前像素是顶面、侧面还是底面时，必须用 `Transform(Instance → World, (0,0,1))`——不能用 `VertexNormalWS`（楔形盒裙边是斜 45° 的），更不能用 `Local → World`（ISM 里组件 Local 是单位变换，会把所有墙面误判成顶面拉出长条纹）。

= 一个意外发现：100 万实例的“免费”星球曲率

有了一套能画到 10 公里地平线的统一管线后，我顺手做了一次星球曲率（$Delta z = -(d_(x y)^2) / (2 R)$）的实验：完全不动世界真值和碰撞，只在 `M_VoxelSurface` 顶点侧接一个材质函数 `MF_WorldCurve` 做视觉下弯。

在包含 #strong[1,018,509 个实例]的场景里一测，开曲率后 GPU p50 从 `5.60 ms` 涨到 `6.14 ms`（#strong[`+0.54 ms`]）。我第一反应觉得合理：百万实例挂了 WPO，被迫走 Nanite 可编程光栅（Programmable Raster），花半毫秒很正常。

但交错关掉 `r.Nanite.ProgrammableRaster` 复测后，数字对不上了——关掉可编程光栅，WPO 依然比基线多出 `+0.51 ms`！展开 `ProfileGPU` 一看，`Nanite::VisBuffer` 只涨了 `0.03 ms`，真正的增量几乎全砸在 #strong[`ShadowDepths`（`0.54 → 1.13 ms`，`+0.59 ms`）]。

原因很简单：UE 的静态网格组件默认把 `ShadowCacheInvalidationBehavior` 设为 `Auto`。引擎只要看见材质连上了 WPO，就会保守地认为网格每帧都在变形，于是#strong[每帧强制把全部 VSM 阴影页标脏重画]。

在 `AVoxelWorldActor` 创建地形静态 ISM 时把它显式切为 #strong[`Rigid`]（风摆树叶与花草保留 `Auto` 并配禁用距离）之后，数据立刻变了脸：

#figure(caption: "1,018,509 实例场景下 WPO 曲率与 VSM 缓存策略的实测 GPU 开销")[
  #set text(size: 0.88em)
  #table(
    columns: (1.3fr, 0.95fr, 1.0fr, 1.05fr, 0.75fr),
    inset: 6pt,
    align: (left, right, right, right, right),
    table.header(
      [配置（1,018,509 实例）],
      [GPU p50 / p95],
      [`ShadowDepths`],
      [`Nanite::VisBuffer`],
      [相对基线],
    ),
    [无 WPO 基线],
    [5.60 / 7.37 ms],
    [0.54 ms],
    [0.42 ms],
    [—],
    [WPO + 默认 `Auto`],
    [6.14 / 7.98 ms],
    [1.13 ms (+0.59)],
    [0.45 ms (+0.03)],
    [+0.54 ms],
    [#strong[WPO + `Rigid`]],
    [#strong[5.66 / 7.49 ms]],
    [#strong[0.54 ms (+0.00)]],
    [#strong[0.44 ms (+0.02)]],
    [#strong[+0.06 ms]],
  )
]

在地球半径（6,371 km）下，相机走 100 米，3 公里外的阴影高度漂移只有 5 厘米；Lumen 200 米内的下沉只有 3 毫米，静态地形当 `Rigid` 缓存完全站得住脚，百万实例曲率的真实 GPU 代价只有 #strong[`+0.06 ms`]。

#figure(
  image("/public/assets/img/2026/voxim-worldcurve-grid-300m.jpg"),
  caption: [300 m 高空视角的 `MF_WorldCurve` 曲率半径六联对照（平面关闭 vs R = 50 km / 20 km / 10 km / 5 km / 2 km，红线为各画面统一参考地平线）。],
)

不过实验做完后，我依然把主材质里的 WPO 引脚#strong[默认断开了]，只保留节点和一键脚本。原因很现实：在真实地球半径和当前 5–10 公里地面视距下，5 公里外只下沉 2 米（屏幕里约 1/4 像素），肉眼根本看不出弯曲；真要做出星球地平线感，要么拉到几百米高空配 30 公里以上远景，要么把半径缩到小星球并同步联动大气层、角色和选择框材质。在产生肉眼可见的收益之前，连 `0.06 ms` 和额外的材质耦合都不值得提前付。

= 目前做到了哪，还欠着什么账

回看整个客户端体素渲染底座，已经落进主线并验证通过的部分很扎实：
- `227/227` 自动化测试全绿，覆盖零厚度/楔形盒向内约束、连续状态零重建、四方统一归约 oracle、3D Boundary Closure 零洞零重面、表皮图集与跨层交接；
- 八大运行场景累计 265 万个采样点零双 owner，36 万实例的 10 公里多级混合世界 GPU p95 `7.15 ms`，并已接入真实 16 km 世界与 UE 5.8 联机运行。

但同样有一笔#strong[还没还清的账]需要明说：#strong[稳定 120 FPS（GameThread p95 ≤ 8.33 ms）至今没有达标]。虽然经过一轮分帧队列、表皮跳过、无伙伴按 Patch 合组等专项优化，冷启动前 10 秒平均帧率已经从 46 fps 提到 76 fps，但在接通真实服务端流送后的重度加载/传送积压窗口里，GameThread p95 仍在 #strong[`9.8–16.4 ms`] 区间波动。Insights 已经把大头锁在 `RefreshDisplays / AdmitDisplays` 以及帧末 `RecreateRenderState` 触发的渲染线程距离场与 GPUScene 提交等待上（放宽 Lumen Surface Cache 合并尺寸后最坏传送卡顿已从 \~90 ms 压到 \~50 ms），这笔性能债留在后续持续消解，不会拿静止帧数字装作已经过线。

推倒 `DynamicMesh`、把体素世界用 10 cm 内收楔形盒送进 Nanite 和 Lumen，换来的是整个客户端再也不用和现代引擎的光照、阴影、远景管线对着干。渲染底座立住之后，下一篇可以接着往两个方向走：客户端侧的共享 Rapier 运动核与历史碰撞时间线，或者回到服务端拆解单写者体素世界怎么把 16 公里存储从 3 GB 压到 21 MB。
