export interface Location {
  lat: string
  long: string
  locality: string
  country: string
}

export interface Circuit {
  circuitId: string
  url?: string
  circuitName: string
  Location: Location
}

export interface SessionTime {
  date: string
  time?: string
}

export interface Race {
  season: string
  round: string
  url?: string
  raceName: string
  Circuit: Circuit
  date: string
  time?: string
  /** weekend odwołany według większości źródeł (scripts/schedule_sources.py) */
  cancelled?: boolean
  FirstPractice?: SessionTime
  SecondPractice?: SessionTime
  ThirdPractice?: SessionTime
  Qualifying?: SessionTime
  Sprint?: SessionTime
  SprintQualifying?: SessionTime
  SprintShootout?: SessionTime
  Results?: RaceResult[]
  QualifyingResults?: QualifyingResult[]
  SprintResults?: RaceResult[]
  Laps?: Lap[]
  PitStops?: PitStop[]
  /** Runda ogłoszona warunkowo (np. czeka na homologację toru). */
  tbc?: boolean
  /** Wyniki wstępne z OpenF1 – Jolpica jeszcze ich nie opublikowała. */
  provisional?: boolean
}

export interface Driver {
  driverId: string
  permanentNumber?: string
  code?: string
  url?: string
  givenName: string
  familyName: string
  dateOfBirth?: string
  dateOfDeath?: string
  nationality?: string
}

export interface Constructor {
  constructorId: string
  url?: string
  name: string
  nationality?: string
}

export interface RaceResult {
  number: string
  position: string
  positionText: string
  points: string
  Driver: Driver
  Constructor: Constructor
  grid: string
  laps: string
  status: string
  Time?: { millis?: string; time: string }
  FastestLap?: {
    rank?: string
    lap: string
    Time?: { time: string }
    AverageSpeed?: { units: string; speed: string }
  }
}

export interface QualifyingResult {
  number: string
  position: string
  Driver: Driver
  Constructor: Constructor
  Q1?: string
  Q2?: string
  Q3?: string
}

export interface DriverStanding {
  position?: string
  positionText: string
  points: string
  wins: string
  Driver: Driver
  Constructors: Constructor[]
}

export interface ConstructorStanding {
  position?: string
  positionText: string
  points: string
  wins: string
  Constructor: Constructor
}

export interface StandingsList {
  season: string
  round: string
  DriverStandings?: DriverStanding[]
  ConstructorStandings?: ConstructorStanding[]
  /** Rundy doliczone ze wstępnych wyników (nazwy wyścigów). */
  provisional?: string[]
}

export interface Lap {
  number: string
  Timings: { driverId: string; position: string; time: string }[]
}

export interface PitStop {
  driverId: string
  lap: string
  stop: string
  time: string
  duration: string
}

export interface MRData {
  limit: string
  offset: string
  total: string
  RaceTable?: { season?: string; round?: string; Races: Race[] }
  StandingsTable?: { season?: string; StandingsLists: StandingsList[] }
  DriverTable?: { Drivers: Driver[] }
  ConstructorTable?: { Constructors: Constructor[] }
  SeasonTable?: { Seasons: { season: string; url?: string }[] }
}
