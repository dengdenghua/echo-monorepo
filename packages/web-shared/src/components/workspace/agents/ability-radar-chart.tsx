import { cn } from "@/lib/utils";

export interface RadarDataPoint {
  dimension: string;
  value: number; // 0-100
  maxValue?: number;
}

export interface AbilityRadarChartProps {
  data: RadarDataPoint[];
  size?: number;
  className?: string;
}

/**
 * 多维能力雷达图
 * 用于展示角色在不同维度的能力水平
 */
export function AbilityRadarChart({
  data,
  size = 240,
  className,
}: AbilityRadarChartProps) {
  const center = size / 2;
  const radius = size / 2 - 40; // 留出边距显示标签
  const levels = 5; // 5个等级环

  // 计算每个点的坐标
  const calculatePoint = (index: number, value: number) => {
    const angle = (Math.PI * 2 * index) / data.length - Math.PI / 2;
    const distance = (value / 100) * radius;
    return {
      x: center + Math.cos(angle) * distance,
      y: center + Math.sin(angle) * distance,
    };
  };

  // 计算标签位置（在最外圈外侧）
  const calculateLabelPosition = (index: number) => {
    const angle = (Math.PI * 2 * index) / data.length - Math.PI / 2;
    const distance = radius + 25;
    return {
      x: center + Math.cos(angle) * distance,
      y: center + Math.sin(angle) * distance,
      angle: (angle * 180) / Math.PI,
    };
  };

  // 生成多边形路径
  const generatePolygonPath = (valueMultiplier = 1) => {
    return data
      .map((item, index) => {
        const point = calculatePoint(index, item.value * valueMultiplier);
        return `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`;
      })
      .join(" ") + " Z";
  };

  // 生成背景网格多边形
  const generateGridPolygon = (level: number) => {
    const levelValue = (level / levels) * 100;
    return data
      .map((_, index) => {
        const point = calculatePoint(index, levelValue);
        return `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`;
      })
      .join(" ") + " Z";
  };

  // 生成轴线
  const generateAxisLines = () => {
    return data.map((_, index) => {
      const point = calculatePoint(index, 100);
      return (
        <line
          key={`axis-${index}`}
          x1={center}
          y1={center}
          x2={point.x}
          y2={point.y}
          stroke="currentColor"
          strokeWidth="1"
          className="text-border"
          opacity="0.3"
        />
      );
    });
  };

  return (
    <div className={cn("relative", className)}>
      <svg width={size} height={size} className="overflow-visible">
        {/* 背景网格 */}
        {Array.from({ length: levels }).map((_, level) => (
          <path
            key={`grid-${level}`}
            d={generateGridPolygon(level + 1)}
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
            className="text-border"
            opacity={0.2}
          />
        ))}

        {/* 轴线 */}
        {generateAxisLines()}

        {/* 数据填充区域 */}
        <path
          d={generatePolygonPath()}
          fill="currentColor"
          className="text-primary"
          opacity={0.2}
        />

        {/* 数据边界线 */}
        <path
          d={generatePolygonPath()}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="text-primary"
        />

        {/* 数据点 */}
        {data.map((item, index) => {
          const point = calculatePoint(index, item.value);
          return (
            <circle
              key={`point-${index}`}
              cx={point.x}
              cy={point.y}
              r="4"
              fill="currentColor"
              className="text-primary"
            />
          );
        })}

        {/* 维度标签 */}
        {data.map((item, index) => {
          const pos = calculateLabelPosition(index);
          return (
            <g key={`label-${index}`}>
              <text
                x={pos.x}
                y={pos.y}
                textAnchor="middle"
                dominantBaseline="middle"
                className="text-xs font-medium fill-foreground"
              >
                {item.dimension}
              </text>
              <text
                x={pos.x}
                y={pos.y + 12}
                textAnchor="middle"
                dominantBaseline="middle"
                className="text-[10px] fill-muted-foreground"
              >
                {item.value}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
