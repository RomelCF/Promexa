import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RouteEstimator } from '../orders/route-estimator';
import { LocationCoordinatesDto } from './dto/location-coordinates.dto';

@Controller('locations')
@UseGuards(JwtAuthGuard)
export class LocationsController {
  constructor(private readonly routeEstimator: RouteEstimator) {}

  @Post('reverse')
  async reverse(@Body() point: LocationCoordinatesDto) {
    return { address: await this.routeEstimator.reverseGeocode(point.latitude, point.longitude) };
  }
}
