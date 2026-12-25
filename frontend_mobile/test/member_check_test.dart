import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:smart_sports_hub/screens/membership_screen.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_sports_hub/screens/member_check_screen.dart';
import 'package:smart_sports_hub/services/api_service.dart';

void main() {
  setUpAll(() => ApiService().socket.disconnect());
  testWidgets(
      'pending card QR encodes the lookup ID without claiming Basic benefits',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues({});
    final api = ApiService().dio;
    final mock = InterceptorsWrapper(onRequest: (options, handler) {
      handler.resolve(Response(requestOptions: options, data: {
        'data': {
          'memberId': 'M-000042',
          'status': 'INACTIVE',
          'tier': 'BASIC',
          'isActive': false,
          'history': []
        }
      }));
    });
    api.interceptors.add(mock);
    addTearDown(() => api.interceptors.remove(mock));
    await tester.pumpWidget(const MaterialApp(home: MembershipScreen()));
    await tester.pumpAndSettle();
    expect(find.byType(QrImageView), findsOneWidget);
    expect(find.textContaining('M-000042'), findsOneWidget);
    expect(find.text('Basic card has no expiry'), findsNothing);
  });
  testWidgets(
      'staff can check an ID and never see stale access for a new member',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues({});
    final api = ApiService().dio;
    final mock = InterceptorsWrapper(onRequest: (options, handler) {
      expect(options.path, '/membership/verify');
      expect(options.method, 'GET');
      final id = options.queryParameters['code'];
      final active = id == 'M-000042';
      handler.resolve(Response(requestOptions: options, data: {
        'data': {
          'memberId': id,
          'name': active ? 'Amina' : 'Ali',
          'tier': active ? 'GOLD' : null,
          'status': active ? 'ACTIVE' : 'SUSPENDED'
        }
      }));
    });
    api.interceptors.add(mock);
    addTearDown(() => api.interceptors.remove(mock));
    await tester.pumpWidget(const MaterialApp(home: MemberCheckScreen()));
    await tester.enterText(find.byType(TextField), 'M-000042');
    await tester.tap(find.text('Check membership'));
    await tester.pumpAndSettle();
    expect(find.text('GOLD · Active'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'M-000043');
    await tester.pump();
    expect(find.text('Amina'), findsNothing);
    await tester.tap(find.text('Check membership'));
    await tester.pumpAndSettle();
    expect(find.textContaining('SUSPENDED'), findsOneWidget);
    expect(find.textContaining('GOLD'), findsNothing);
    expect(find.text('Reinstate'), findsNothing);
  });
}
