import SwiftUI

public enum EchoFamilyTheme: String, CaseIterable, Codable, Identifiable {
    case aurora
    case ocean
    case ember
    case forest
    case graphite
    case sakura

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .aurora: return "极光 Aurora"
        case .ocean: return "深海 Ocean"
        case .ember: return "琥珀 Ember"
        case .forest: return "松林 Forest"
        case .graphite: return "石墨 Graphite"
        case .sakura: return "樱云 Sakura"
        }
    }

    public var accentColor: Color {
        switch self {
        case .aurora: return Color(red: 0.43, green: 0.36, blue: 0.96)
        case .ocean: return Color(red: 0.08, green: 0.56, blue: 0.92)
        case .ember: return Color(red: 0.92, green: 0.44, blue: 0.16)
        case .forest: return Color(red: 0.13, green: 0.65, blue: 0.45)
        case .graphite: return Color(red: 0.42, green: 0.46, blue: 0.52)
        case .sakura: return Color(red: 0.88, green: 0.34, blue: 0.58)
        }
    }

    public var surfaceTint: Color {
        accentColor.opacity(0.12)
    }
}
