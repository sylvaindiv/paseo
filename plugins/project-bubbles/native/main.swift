import AppKit
import Combine
import CoreGraphics
import QuartzCore
import SwiftUI

final class FloatingPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }

    init(title: String) {
        super.init(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel],
                   backing: .buffered, defer: false)
        self.title = title
        isFloatingPanel = true
        level = .floating
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        hidesOnDeactivate = false
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        animationBehavior = .none
    }

    func place(_ frame: NSRect) {
        if self.frame != frame { setFrame(frame, display: true) }
    }
}

final class ClickableHostingView: NSHostingView<BubbleView> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

private struct PopoverSnapshot {
    let frame: NSRect
    let image: NSImage
}

private final class PopoverFollow {
    let layer = CALayer()
    private let outgoing = CALayer()
    private let incoming = CALayer()
    private let start: PopoverSnapshot
    private let finish: PopoverSnapshot
    private let carrier: NSRect

    init(start: PopoverSnapshot, finish: PopoverSnapshot, carrier: NSRect) {
        self.start = start
        self.finish = finish
        self.carrier = carrier
        layer.anchorPoint = CGPoint(x: 0, y: 1)
        layer.masksToBounds = true
        for (content, snapshot) in [(incoming, finish), (outgoing, start)] {
            content.anchorPoint = CGPoint(x: 0, y: 1)
            content.bounds = CGRect(origin: .zero, size: snapshot.frame.size)
            content.contents = snapshot.image.cgImage(forProposedRect: nil, context: nil, hints: nil)
            layer.addSublayer(content)
        }
    }

    var frame: NSRect {
        (layer.presentation() ?? layer).frame.offsetBy(dx: carrier.minX, dy: carrier.minY)
    }

    func snapshot() -> PopoverSnapshot {
        let frame = self.frame
        let image = NSImage(size: frame.size)
        image.lockFocus()
        let opacity = CGFloat((outgoing.presentation() ?? outgoing).opacity)
        finish.image.draw(at: NSPoint(x: 0, y: frame.height - finish.frame.height),
                          from: .zero, operation: .sourceOver, fraction: 1)
        start.image.draw(at: NSPoint(x: 0, y: frame.height - start.frame.height),
                         from: .zero, operation: .sourceOver, fraction: opacity)
        image.unlockFocus()
        return PopoverSnapshot(frame: frame, image: image)
    }

    func animate(easing: CAMediaTimingFunction) {
        func point(_ frame: NSRect) -> CGPoint {
            CGPoint(x: frame.minX - carrier.minX, y: frame.maxY - carrier.minY)
        }
        let startHeight = start.frame.height
        let targetHeight = finish.frame.height
        layer.position = point(finish.frame)
        layer.bounds = CGRect(origin: .zero, size: finish.frame.size)
        incoming.position.y = targetHeight
        outgoing.position.y = targetHeight
        outgoing.opacity = 0

        func add(_ layer: CALayer, _ key: String, _ from: Any, _ to: Any, duration: CFTimeInterval = 0.21) {
            let animation = CABasicAnimation(keyPath: key)
            animation.fromValue = from
            animation.toValue = to
            animation.duration = duration
            animation.timingFunction = easing
            layer.add(animation, forKey: key)
        }

        add(layer, "position", point(start.frame), point(finish.frame))
        add(layer, "bounds", CGRect(origin: .zero, size: start.frame.size), layer.bounds)
        for content in [incoming, outgoing] {
            add(content, "position.y", startHeight, targetHeight)
        }
        add(outgoing, "opacity", 1, 0, duration: 0.15)
    }
}

final class FloatingWindow: NSObject {
    let panel = FloatingPanel(title: "Bulles de projets")
    let popover = FloatingPanel(title: "Conversations du projet")
    let content: ClickableHostingView
    let popoverContent: ClickableHostingView
    private enum PopoverPhase { case hidden, shown, fadingOut }
    private var popoverPhase = PopoverPhase.hidden
    private var transitionID = 0
    private var popoverRestFrame = NSRect.zero
    private var workspaceResizeTop: CGFloat?
    private var presentedProjectID: String?
    private var popoverOffset: CGFloat = 0
    private let popoverContainer = NSView()
    private var projectChanges: AnyCancellable?
    private var pendingProjectSwitch: (id: String, snapshot: PopoverSnapshot)?
    private var following: PopoverFollow?
    var shownPopoverFrame: NSRect { following?.frame ?? popover.frame }
    var isFollowingBubble: Bool { following != nil }
    private let reduceMotion: () -> Bool
    private let report: ([String: Any]) -> Void
    private let model: BubbleModel
    private var updates: AnyCancellable?
    private var displayUpdates: AnyCancellable?
    private var railSizeBudget: CGSize = .zero
    private var screenSize: CGSize = .zero
    private var placementQueued = false
    private var activeBubble: BubbleAnchor?
    private var drag: (pointer: CGPoint, start: CGPoint, anchor: CGPoint)?
    private var localKeyMonitor: Any?
    private var escapeTap: CFMachPort?
    private var escapeSource: CFRunLoopSource?
    private var lastEscapeAccess: Bool?
    var closeShortcut: BubbleCloseShortcut? = BubbleCloseShortcut(keyCode: 53, modifiers: 0)
    private var colorProjectID: String?
    private let monitorsInput: Bool

    init(model: BubbleModel, report: @escaping ([String: Any]) -> Void = { _ in },
         monitorsInput: Bool = true,
         reduceMotion: @escaping () -> Bool = { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }) {
        self.model = model
        self.report = report
        self.monitorsInput = monitorsInput
        self.reduceMotion = reduceMotion
        content = ClickableHostingView(rootView: BubbleView(model: model, screenSize: .zero))
        popoverContent = ClickableHostingView(rootView: BubbleView(model: model, screenSize: .zero, isSidePopover: true))
        super.init()
        content.sizingOptions = [.intrinsicContentSize]
        popoverContent.sizingOptions = [.intrinsicContentSize]
        popoverContent.wantsLayer = true
        panel.contentView = content
        popoverContainer.wantsLayer = true
        popoverContainer.layer?.masksToBounds = true
        popoverContent.frame = popoverContainer.bounds
        popoverContainer.addSubview(popoverContent)
        popover.contentView = popoverContainer
        projectChanges = model.$selectedProject.dropFirst().sink { [weak self] in self?.prepareProjectSwitch(to: $0) }
        updates = model.objectWillChange.sink { [weak self] in self?.queuePlacement() }
        displayUpdates = NotificationCenter.default.publisher(for: NSApplication.didChangeScreenParametersNotification)
            .sink { [weak self] _ in self?.place() }
        place()
        panel.orderFrontRegardless()
    }

    private func queuePlacement(after delay: TimeInterval = 0) {
        guard !placementQueued else { return }
        placementQueued = true
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self else { return }
            self.placementQueued = false
            self.place()
        }
    }

    func moveRail(_ phase: RailDrag, to point: CGPoint) {
        if phase == .start {
            drag = (point, point, CGPoint(x: panel.frame.minX, y: panel.frame.maxY))
            model.beginRailDrag()
        }
        guard let current = drag else { return }
        drag = (point, current.start, current.anchor)
        place()
        if phase == .finish {
            let frame = panel.frame
            let screen = screen(at: point)
            drag = nil
            if let screen { model.finishRailDrag(at: RailPosition.dropped(frame: frame, in: screen.visibleFrame)) }
            place()
        }
    }

    private func screen(at point: CGPoint?) -> NSScreen? {
        if let point, let screen = NSScreen.screens.first(where: { $0.frame.contains(point) }) { return screen }
        return NSScreen.screens.first
    }

    func place() {
        let saved = model.railPosition
        guard let screen = screen(at: drag?.pointer ?? saved?.point) else { return }
        let area = screen.visibleFrame
        var position = saved
        if let drag {
            let point = CGPoint(x: drag.anchor.x + drag.pointer.x - drag.start.x,
                                y: drag.anchor.y + drag.pointer.y - drag.start.y)
            position = RailPosition(point: point, docked: false)
        }
        var budget = drag != nil && screenSize == area.size ? railSizeBudget : area.size
        if drag == nil, let saved, !saved.docked {
            let freeTop = min(saved.point.y, area.maxY - RailPosition.margin)
            budget.height = min(budget.height, max(120, freeTop - area.minY + RailPosition.margin))
        }
        if railSizeBudget != budget {
            railSizeBudget = budget
            content.rootView = BubbleView(model: model, screenSize: railSizeBudget,
                                          onActiveBubble: { [weak self] anchor in
                                              guard let self, self.activeBubble != anchor else { return }
                                              self.activeBubble = anchor
                                              self.queuePlacement()
                                          }, onRailDrag: { [weak self] phase, point in self?.moveRail(phase, to: point) })
        }
        if screenSize != area.size {
            screenSize = area.size
            updatePopoverContent(projectID: presentedProjectID)
        }
        let size = content.fittingSize
        let frame = RailPosition.frame(size: size, in: area, position: position)
        panel.place(frame)
        placePopover(in: area)
        let projectId = model.requestProject
        var rect: Any = NSNull()
        if let projectId, let primary = NSScreen.screens.first,
           let index = model.railProjects.firstIndex(where: { $0.id == projectId }) {
            let bubbleY = activeBubble.flatMap { $0.projectId == projectId ? $0.frame.minY : nil }
            let fromTop = min(frame.height - 42, bubbleY ?? (35 + CGFloat(index) * 60))
            rect = ["x": frame.minX, "y": primary.frame.maxY - frame.maxY + max(0, fromTop),
                    "width": frame.width, "height": CGFloat(50)]
        }
        report(["type": "placement", "covered": model.requests.map(\.key),
                "projectId": projectId as Any? ?? NSNull(), "frame": rect])
    }

    private func capturePopover(frame: NSRect) -> PopoverSnapshot? {
        let bounds = popoverContent.bounds
        guard bounds.width > 0, bounds.height > 0,
              let bitmap = popoverContent.bitmapImageRepForCachingDisplay(in: bounds) else { return nil }
        popoverContent.cacheDisplay(in: bounds, to: bitmap)
        let image = NSImage(size: bounds.size)
        image.addRepresentation(bitmap)
        return PopoverSnapshot(frame: frame, image: image)
    }

    private func prepareProjectSwitch(to projectID: String?) {
        pendingProjectSwitch = nil
        guard let projectID, let previous = model.selectedProject, previous != projectID,
              model.animatesSideEntrance, popoverPhase == .shown, !reduceMotion(),
              let snapshot = following?.snapshot() ?? capturePopover(frame: popover.frame)
        else { return }
        pendingProjectSwitch = (projectID, snapshot)
    }

    private func placeLivePopover(_ frame: NSRect) {
        popover.place(frame)
        popoverContent.frame = NSRect(origin: .zero, size: frame.size)
    }

    private func followBubble(from start: PopoverSnapshot, to frame: NSRect) {
        let carrier = start.frame.union(frame)
        let previous = following
        following = nil
        previous?.layer.removeFromSuperlayer()
        popover.place(carrier)
        popoverContent.frame = NSRect(origin: .zero, size: frame.size)
        popoverContent.isHidden = false
        popoverContent.layoutSubtreeIfNeeded()
        guard let finish = capturePopover(frame: frame) else {
            stopFollowing()
            placeLivePopover(frame)
            return
        }
        let motion = PopoverFollow(start: start, finish: finish, carrier: carrier)
        following = motion
        popoverContent.isHidden = true
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        CATransaction.setCompletionBlock { [weak self, weak motion] in
            guard let self, let motion, self.following === motion else { return }
            self.placeLivePopover(self.popoverRestFrame)
            self.stopFollowing()
        }
        popoverContainer.layer?.addSublayer(motion.layer)
        motion.animate(easing: popoverEasing)
        CATransaction.commit()
    }

    private func stopFollowing() {
        let previous = following
        following = nil
        previous?.layer.removeFromSuperlayer()
        popoverContent.isHidden = false
        pendingProjectSwitch = nil
    }

    private func updatePopoverContent(projectID: String?) {
        if presentedProjectID != projectID { workspaceResizeTop = nil }
        presentedProjectID = projectID
        popoverContent.rootView = BubbleView(model: model, screenSize: screenSize, isSidePopover: true,
                                              sideProjectID: projectID, onCustomTint: { [weak self] project in
                                                  self?.showColorPanel(for: project)
                                              }, onToggleWorkspace: { [weak self] id in
                                                  guard let self else { return }
                                                  self.workspaceResizeTop = self.popoverRestFrame.maxY
                                                  self.model.toggleWorkspace(id)
                                              })
    }

    private func showColorPanel(for project: Project) {
        let picker = NSColorPanel.shared
        picker.setTarget(nil)
        let (red, green, blue) = model.tints[project.id]?.rgb ?? (0.25, 0.45, 0.8)
        picker.color = NSColor(srgbRed: red, green: green, blue: blue, alpha: 1)
        picker.showsAlpha = false
        picker.isContinuous = true
        picker.hidesOnDeactivate = false
        picker.collectionBehavior = popover.collectionBehavior
        if let area = popover.screen?.visibleFrame {
            let size = picker.frame.size
            let left = popover.frame.minX - size.width - 8
            let x = left >= area.minX ? left : popover.frame.maxX + 8
            let y = popover.frame.maxY - size.height
            picker.setFrameOrigin(NSPoint(x: max(area.minX, min(x, area.maxX - size.width)),
                                          y: max(area.minY, min(y, area.maxY - size.height))))
        }
        colorProjectID = project.id
        picker.setTarget(self)
        picker.setAction(#selector(applyCustomColor(_:)))
        picker.orderFrontRegardless()
    }

    @objc func applyCustomColor(_ picker: NSColorPanel) {
        guard let colorProjectID, let color = picker.color.usingColorSpace(.sRGB) else { return }
        func channel(_ value: CGFloat) -> UInt32 { UInt32((min(1, max(0, value)) * 255).rounded()) }
        let hex = (channel(color.redComponent) << 16) | (channel(color.greenComponent) << 8) | channel(color.blueComponent)
        model.setTint(.custom(hex), for: colorProjectID)
    }

    private func placePopover(in area: NSRect) {
        guard model.sideProject != nil || model.drawer == .hidden else {
            if model.closingSideProject != nil, popoverPhase != .hidden, !reduceMotion() {
                fadeOutPopover()
            } else {
                hidePopover()
            }
            return
        }
        let activityID = model.activityProject?.id
        let isActivity = activityID != nil && model.sideProject?.id == activityID
        let activityAnchor = activeBubble.flatMap { $0.projectId == activityID ? $0 : nil }
        if isActivity && activityAnchor == nil { return }
        if presentedProjectID != model.sideProject?.id {
            updatePopoverContent(projectID: model.sideProject?.id)
        }
        let size = model.sideProject.map {
            SideCardLayout.size(groups: model.visibleWorkspaces($0), screen: area.size,
                                showsTints: model.sideColorsOpen, isAlert: model.isActivityAlert(for: $0.id))
        } ?? popoverContent.fittingSize
        guard size.width > 0, size.height > 0 else {
            queuePlacement(after: 0.008)
            return
        }
        let rail = panel.frame
        let offset = model.drawer == .hidden ? 0 : (activityAnchor?.offset ?? model.sideCardOffset)
        let docked = model.railPosition?.docked != false
        let dockedY = docked ? rail.minY + 9 + offset : rail.maxY - 9 - offset - size.height
        let preferredY = workspaceResizeTop.map { $0 - size.height } ?? dockedY
        let y = max(area.minY + 10, min(preferredY, area.maxY - size.height - 10))
        let left = rail.minX + 8 - size.width
        let preferredX = left >= area.minX + 10 ? left : rail.maxX - 8
        let x = max(area.minX + 10, min(preferredX, area.maxX - size.width - 10))
        let frame = NSRect(x: x, y: y, width: size.width, height: size.height)
        let changed = frame != popoverRestFrame
        popoverRestFrame = frame
        popoverOffset = frame.midX < rail.midX ? 4 : -4
        if let swap = pendingProjectSwitch, swap.id == model.selectedProject, !reduceMotion() {
            pendingProjectSwitch = nil
            followBubble(from: swap.snapshot, to: frame)
        } else if changed && popoverPhase != .hidden {
            if let following, !reduceMotion() {
                followBubble(from: following.snapshot(), to: frame)
            } else {
                stopFollowing()
                placeLivePopover(frame)
            }
        }
        showPopover(animated: model.drawer == nil && model.animatesSideEntrance && !reduceMotion())
    }

    private func showPopover(animated: Bool) {
        guard popoverPhase != .shown else { return }
        let wasHidden = popoverPhase == .hidden
        popoverPhase = .shown
        transitionID += 1
        if wasHidden {
            placeLivePopover(popoverRestFrame)
            slidePopover(to: animated ? popoverOffset : 0, duration: 0)
            popover.alphaValue = animated ? 0 : 1
            popover.orderFrontRegardless()
        }
        animatePopover(shift: 0, opacity: 1, duration: animated ? 0.125 : 0,
                       from: wasHidden && animated ? popoverOffset : nil)
        startEscapeMonitoring()
    }

    private func fadeOutPopover() {
        guard popoverPhase == .shown else { return }
        if isFollowingBubble {
            placeLivePopover(popoverRestFrame)
            stopFollowing()
        }
        popoverPhase = .fadingOut
        transitionID += 1
        let closing = transitionID
        animatePopover(shift: popoverOffset, opacity: 0, duration: 0.11) { [weak self] in
            guard let self, self.transitionID == closing else { return }
            self.hidePopover()
        }
    }

    private let popoverEasing = CAMediaTimingFunction(controlPoints: 0.23, 1, 0.32, 1)

    private func slidePopover(to offset: CGFloat, duration: TimeInterval, from start: CGFloat? = nil) {
        guard let layer = popoverContent.layer else { return }
        let property = "transform.translation.x"
        let animationKey = "paseo.hover.slide"
        let previous = start ?? (layer.presentation() ?? layer).affineTransform().tx
        layer.removeAnimation(forKey: animationKey)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.setAffineTransform(CGAffineTransform(translationX: offset, y: 0))
        if duration > 0 && previous != offset {
            let slide = CABasicAnimation(keyPath: property)
            slide.fromValue = previous
            slide.toValue = offset
            slide.duration = duration
            slide.timingFunction = popoverEasing
            layer.add(slide, forKey: animationKey)
        }
        CATransaction.commit()
    }

    private func animatePopover(shift: CGFloat, opacity: CGFloat, duration: TimeInterval, from start: CGFloat? = nil,
                                completion: (() -> Void)? = nil) {
        slidePopover(to: shift, duration: duration, from: start)
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = duration
            context.timingFunction = popoverEasing
            popover.animator().alphaValue = opacity
        }, completionHandler: completion)
    }

    private func hidePopover() {
        stopFollowing()
        stopEscapeMonitoring()
        if popoverPhase != .hidden {
            popoverPhase = .hidden
            transitionID += 1
            popover.orderOut(nil)
            updatePopoverContent(projectID: nil)
        }
        model.finishSideClose()
    }

    func handleCloseShortcut(keyCode: Int64, modifiers: UInt64) {
        let mask: UInt64 = (1 << 17) | (1 << 18) | (1 << 19) | (1 << 20)
        guard let closeShortcut, closeShortcut.keyCode == keyCode,
              closeShortcut.modifiers == (modifiers & mask), popoverPhase == .shown else { return }
        model.dismissProjectPanel()
    }

    private func startEscapeMonitoring() {
        guard monitorsInput, localKeyMonitor == nil else { return }
        localKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            self?.handleCloseShortcut(keyCode: Int64(event.keyCode), modifiers: UInt64(event.modifierFlags.rawValue))
            return event
        }
        updateEscapeAccess()
    }

    func updateEscapeAccess(requested: Bool = false) {
        var available = CGPreflightListenEventAccess()
        if requested && !available {
            available = CGRequestListenEventAccess()
            if !available, let settings = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent") {
                NSWorkspace.shared.open(settings)
            }
        }
        if available && popoverPhase == .shown && escapeTap == nil {
            startEscapeTap()
            available = escapeTap != nil
        } else if !available {
            stopEscapeTap()
        }
        if available != lastEscapeAccess {
            lastEscapeAccess = available
            report(["type": "escape", "available": available])
        }
    }

    private func startEscapeTap() {
        guard monitorsInput, let tap = CGEvent.tapCreate(
            tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly,
            eventsOfInterest: 1 << CGEventType.keyDown.rawValue, callback: { _, type, event, context in
                if let context {
                    let window = Unmanaged<FloatingWindow>.fromOpaque(context).takeUnretainedValue()
                    if type == .keyDown {
                        window.handleCloseShortcut(keyCode: event.getIntegerValueField(.keyboardEventKeycode), modifiers: event.flags.rawValue)
                    } else if let tap = window.escapeTap {
                        CGEvent.tapEnable(tap: tap, enable: true)
                    }
                }
                return Unmanaged.passUnretained(event)
            }, userInfo: Unmanaged.passUnretained(self).toOpaque()),
              let source = CFMachPortCreateRunLoopSource(nil, tap, 0) else { return }
        escapeTap = tap
        escapeSource = source
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
    }

    private func stopEscapeTap() {
        if let escapeSource { CFRunLoopRemoveSource(CFRunLoopGetMain(), escapeSource, .commonModes) }
        if let escapeTap { CFMachPortInvalidate(escapeTap) }
        escapeTap = nil
        escapeSource = nil
    }

    private func stopEscapeMonitoring() {
        if let localKeyMonitor { NSEvent.removeMonitor(localKeyMonitor) }
        localKeyMonitor = nil
        stopEscapeTap()
    }

    func orderOut() {
        hidePopover()
        panel.orderOut(nil)
        if colorProjectID != nil { NSColorPanel.shared.orderOut(nil) }
    }
}

let args = CommandLine.arguments
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
#if BUBBLES_TEST
if args.count == 3 && args[1] == "--verify" {
    try verifyBubbles(in: URL(fileURLWithPath: args[2], isDirectory: true))
    exit(0)
}
#endif
guard args.count == 2 else { exit(64) }
let preferences = URL(fileURLWithPath: args[1])
func writeHelperMessage(_ value: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]) {
        FileHandle.standardOutput.write(data + Data("\n".utf8))
    }
}
let model = BubbleModel(preferences: preferences, openProject: { id in
    writeHelperMessage(["type": "openProject", "projectId": id])
}) { id in
    FileHandle.standardOutput.write(Data("\(id)\n".utf8))
}
let floatingWindow = FloatingWindow(model: model, report: writeHelperMessage)
floatingWindow.updateEscapeAccess()
DispatchQueue.global(qos: .utility).async {
    let decoder = JSONDecoder()
    while let line = readLine() {
        guard let message = try? decoder.decode(Message.self, from: Data(line.utf8)) else { continue }
        DispatchQueue.main.async {
            if let snapshot = message.snapshot { model.apply(snapshot) }
            if let requests = message.requests { model.applyRequests(requests, extra: message.extra ?? []) }
            if let activity = message.activity { model.showActivity(activity) }
            if message.collapse == true { model.collapseRequest() }
            if message.showHidden == true, model.drawer != .hidden { model.toggleDrawer(.hidden) }
            if let update = message.closeShortcut { floatingWindow.closeShortcut = update.shortcut }
            if message.enableEscape == true || message.checkEscape == true {
                floatingWindow.updateEscapeAccess(requested: message.enableEscape == true)
            }
        }
    }
    DispatchQueue.main.async {
        floatingWindow.orderOut()
        app.terminate(nil)
    }
}
app.run()
