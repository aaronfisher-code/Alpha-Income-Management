/**
 * Exact port of components/CurvedFittedAreaChart.java (Jasper Potts tridiagonal
 * open-ended cubic Bezier spline solver) so charts render mathematically identical
 * curves to the JavaFX desktop client.
 */

export interface Point2D {
  x: number;
  y: number;
}

function getFirstControlPoints(rhs: number[]): number[] {
  const n = rhs.length;
  const x = new Array<number>(n);
  const tmp = new Array<number>(n);
  let b = 2.0;
  x[0] = rhs[0] / b;
  for (let i = 1; i < n; i++) {
    tmp[i] = 1 / b;
    b = (i < n - 1 ? 4.0 : 3.5) - tmp[i];
    x[i] = (rhs[i] - x[i - 1]) / b;
  }
  for (let i = 1; i < n; i++) {
    x[n - i - 1] -= tmp[n - i] * x[n - i];
  }
  return x;
}

export function calcCurveControlPoints(dataPoints: Point2D[]): {
  first: Point2D[];
  second: Point2D[];
} {
  const n = dataPoints.length - 1;
  if (n <= 0) return { first: [], second: [] };
  if (n === 1) {
    const first: Point2D[] = [
      {
        x: (2 * dataPoints[0].x + dataPoints[1].x) / 3,
        y: (2 * dataPoints[0].y + dataPoints[1].y) / 3,
      },
    ];
    const second: Point2D[] = [
      {
        x: 2 * first[0].x - dataPoints[0].x,
        y: 2 * first[0].y - dataPoints[0].y,
      },
    ];
    return { first, second };
  }

  const rhsX = new Array<number>(n);
  for (let i = 1; i < n - 1; i++) {
    rhsX[i] = 4 * dataPoints[i].x + 2 * dataPoints[i + 1].x;
  }
  rhsX[0] = dataPoints[0].x + 2 * dataPoints[1].x;
  rhsX[n - 1] = (8 * dataPoints[n - 1].x + dataPoints[n].x) / 2.0;
  const x = getFirstControlPoints(rhsX);

  const rhsY = new Array<number>(n);
  for (let i = 1; i < n - 1; i++) {
    rhsY[i] = 4 * dataPoints[i].y + 2 * dataPoints[i + 1].y;
  }
  rhsY[0] = dataPoints[0].y + 2 * dataPoints[1].y;
  rhsY[n - 1] = (8 * dataPoints[n - 1].y + dataPoints[n].y) / 2.0;
  const y = getFirstControlPoints(rhsY);

  const first: Point2D[] = new Array(n);
  const second: Point2D[] = new Array(n);
  for (let i = 0; i < n; i++) {
    first[i] = { x: x[i], y: y[i] };
    if (i < n - 1) {
      second[i] = {
        x: 2 * dataPoints[i + 1].x - x[i + 1],
        y: 2 * dataPoints[i + 1].y - y[i + 1],
      };
    } else {
      second[i] = {
        x: (dataPoints[n].x + x[n - 1]) / 2,
        y: (dataPoints[n].y + y[n - 1]) / 2,
      };
    }
  }
  return { first, second };
}

export function buildSmoothAreaPaths(
  dataPoints: Point2D[],
  zeroY: number
): { strokePath: string; fillPath: string } {
  if (dataPoints.length === 0) return { strokePath: '', fillPath: '' };
  if (dataPoints.length === 1) {
    const p = dataPoints[0];
    return {
      strokePath: `M ${p.x.toFixed(2)} ${p.y.toFixed(2)}`,
      fillPath: `M ${p.x.toFixed(2)} ${zeroY.toFixed(2)} L ${p.x.toFixed(2)} ${p.y.toFixed(2)} Z`,
    };
  }

  const { first, second } = calcCurveControlPoints(dataPoints);
  const strokeParts = [`M ${dataPoints[0].x.toFixed(2)} ${dataPoints[0].y.toFixed(2)}`];
  const fillParts = [
    `M ${dataPoints[0].x.toFixed(2)} ${zeroY.toFixed(2)}`,
    `L ${dataPoints[0].x.toFixed(2)} ${dataPoints[0].y.toFixed(2)}`,
  ];

  for (let i = 1; i < dataPoints.length; i++) {
    const c1 = first[i - 1];
    const c2 = second[i - 1];
    const p = dataPoints[i];
    const seg = `C ${c1.x.toFixed(2)} ${c1.y.toFixed(2)}, ${c2.x.toFixed(2)} ${c2.y.toFixed(2)}, ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
    strokeParts.push(seg);
    fillParts.push(seg);
  }

  const last = dataPoints[dataPoints.length - 1];
  fillParts.push(`L ${last.x.toFixed(2)} ${zeroY.toFixed(2)}`, 'Z');

  return { strokePath: strokeParts.join(' '), fillPath: fillParts.join(' ') };
}
