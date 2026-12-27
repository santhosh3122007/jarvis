export interface WeatherBrief {
  ok: boolean;
  city: string;
  temperatureC?: number;
  maxC?: number;
  minC?: number;
  summary: string;
}

export async function fetchWeatherBriefData(
  city: string,
  options?: { timeoutMs?: number; fetchImpl?: typeof fetch }
): Promise<WeatherBrief> {
  const safeCity = city.trim();
  if (!safeCity) {
    return { ok: false, city: '', summary: 'City is required for weather lookup.' };
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 6000;

  try {
    const geoRes = await fetchFn(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(safeCity)}&count=1`,
      { signal: AbortSignal.timeout(timeoutMs) }
    );
    if (!geoRes.ok) {
      return { ok: false, city: safeCity, summary: 'Weather is unavailable right now.' };
    }
    const geoData = (await geoRes.json()) as {
      results?: Array<{ latitude: number; longitude: number; name?: string }>;
    };
    const place = geoData.results?.[0];
    if (!place) {
      return { ok: false, city: safeCity, summary: `I could not find ${safeCity}.` };
    }

    const weatherRes = await fetchFn(
      `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(
        String(place.latitude)
      )}&longitude=${encodeURIComponent(
        String(place.longitude)
      )}&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=2`,
      { signal: AbortSignal.timeout(timeoutMs) }
    );
    if (!weatherRes.ok) {
      return { ok: false, city: safeCity, summary: 'Weather is unavailable right now.' };
    }
    const data = (await weatherRes.json()) as {
      current?: { temperature_2m?: number };
      daily?: { temperature_2m_max?: number[]; temperature_2m_min?: number[] };
    };
    const temp = data.current?.temperature_2m;
    const max = data.daily?.temperature_2m_max?.[0];
    const min = data.daily?.temperature_2m_min?.[0];
    const displayCity = place.name || safeCity;
    return {
      ok: true,
      city: displayCity,
      temperatureC: temp,
      maxC: max,
      minC: min,
      summary: `${displayCity}: ${temp}°C now, high ${max}°C / low ${min}°C.`,
    };
  } catch {
    return { ok: false, city: safeCity, summary: 'Weather data is unavailable right now.' };
  }
}
